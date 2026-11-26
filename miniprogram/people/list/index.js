// 人员管理名单：待批准卡片 + 在用 / 已停用 + 名单（新加入的在最前）+ 添加人员。场长只会拿到本基地的人，越界由服务端拒绝。
const f = require('../../services/farm')
const P = require('../../services/people')
// 已停用 = 停用的（SUSPENDED）+ 已离开的（LEFT，也显示为已停用）；服务端一次只能筛一种，读完一种接着读下一种。
const FILTERS = { ACTIVE: ['ACTIVE'], STOPPED: ['SUSPENDED', 'LEFT'] }
const REJECT_REASONS = ['不是本基地的人', '信息不全', '其他（可补充说明）']
Page({
  data: { session: {}, loading: false, searching: false, error: '', notice: '', allowed: false, authority: { pendingCount: 0 }, applications: [], members: [], query: '', filter: 'ACTIVE', hasMore: false, cursor: '', loadingMore: false, busyId: '', noStations: false, isPlatform: false },
  onShow() {
    this.hidden = false
    // 从“添加人员”回来：回到“在用”、清掉搜索、回到顶部，刚加的人在最上面。
    if (this.fromAdd) { this.fromAdd = false; this.setData({ query: '', filter: 'ACTIVE' }); if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 0 }) }
    return this.reload()
  },
  onHide() { this.hidden = true; this.sequence = (this.sequence || 0) + 1; this.stopTimer() },
  onUnload() { this.onHide() },
  stopTimer() { if (this.timer) { clearTimeout(this.timer); this.timer = null } },
  // 读一页：当前一种状态读完了就接着读下一种。
  async fetch(filter, q, statusIndex, cursor) {
    const statuses = FILTERS[filter] || FILTERS.ACTIVE
    let index = statusIndex, next = cursor, items = []
    for (;;) {
      const result = await P.api.members(f, { q, status: statuses[index], cursor: next })
      items = items.concat(result.items || [])
      if (result.has_more) return { items, hasMore: true, cursor: result.next_cursor || '', statusIndex: index }
      if (index + 1 >= statuses.length) return { items, hasMore: false, cursor: '', statusIndex: index }
      index += 1; next = ''
      if (items.length) return { items, hasMore: true, cursor: '', statusIndex: index }
    }
  },
  async reload() {
    // 打字停顿触发的搜索：不在页顶出“正在读取”（会把搜索框顶下去），旧名单保留到新结果回来
    const quiet = this.quietReload === true; this.quietReload = false
    if (!f.requireCompany(this)) return
    this.stopTimer()
    const sequence = this.sequence = (this.sequence || 0) + 1, scope = f.session.snapshot()
    const active = () => !this.hidden && sequence === this.sequence && f.session.matches(scope)
    // 平台超级管理员从平台“人员”入口进来（会话带平台管理员身份）：给“换公司”。
    this.setData({ loading: !quiet, searching: quiet, loadingMore: false, busyId: '', error: '', isPlatform: !!(this.data.session || {}).adminUserId })
    try {
      const authority = await P.api.authority(f)
      if (!active()) return
      if (authority.kind === 'NONE') { this.setData({ allowed: false, loading: false, searching: false, error: '当前账号没有人员管理权限' }); return }
      const filter = this.data.filter, q = this.data.query.trim()
      this.activeQuery = q
      const [page, applications] = await Promise.all([this.fetch(filter, q, 0, ''), P.api.pending(f)])
      if (!active()) return
      this.statusIndex = page.statusIndex
      // 场长名下没有基地：添加人员会卡在选范围，直接说明并收起添加入口。
      const noStations = authority.kind === 'STATION_MANAGER' && !authority.allCompany && !authority.stationIds.length
      this.setData({ allowed: true, authority, noStations, loading: false, searching: false, applications, members: page.items.map(m => P.memberView(m, P.koiOf(f))), hasMore: page.hasMore, cursor: page.cursor })
    } catch (error) { if (active()) { this.setData({ searching: false }); f.error(this, error) } }
  },
  // 输入停顿 0.4 秒自动搜索；读取中再搜也照样搜（旧结果按序号丢弃）。
  queryInput(e) { this.setData({ query: e.detail.value }); this.stopTimer(); this.timer = setTimeout(() => { this.timer = null; this.quietReload = true; this.reload() }, 400) },
  search() { this.stopTimer(); return this.reload() },
  clearQuery() { this.stopTimer(); this.setData({ query: '' }); return this.reload() },
  setFilter(e) {
    const filter = e.currentTarget.dataset.filter
    if (!FILTERS[filter] || filter === this.data.filter) return
    this.setData({ filter, members: [], hasMore: false, cursor: '' })
    return this.reload()
  },
  async more() {
    if (!this.data.hasMore || this.data.loadingMore || this.data.loading || this.data.searching) return
    const scope = f.session.snapshot(), sequence = this.sequence
    this.setData({ loadingMore: true })
    try {
      const page = await this.fetch(this.data.filter, this.activeQuery || '', this.statusIndex || 0, this.data.cursor)
      if (this.hidden || sequence !== this.sequence || !f.session.matches(scope)) return
      this.statusIndex = page.statusIndex
      this.setData({ members: this.data.members.concat(page.items.map(m => P.memberView(m, P.koiOf(f)))), hasMore: page.hasMore, cursor: page.cursor })
    } catch (error) { if (!this.hidden) this.actionError(error) }
    finally { if (!this.hidden) this.setData({ loadingMore: false }) }
  },
  // 点了按钮出错：错误条在页面顶部，弹提示并滚回顶部，免得以为没反应。
  actionError(error) {
    f.error(this, error)
    if (this.data.error) wx.showToast({ title: this.data.error, icon: 'none', duration: 3000 })
    if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 200 })
  },
  add() { this.fromAdd = true; wx.navigateTo({ url: '/people/add/index' }) },
  switchCompany() { wx.navigateTo({ url: '/platform/companies/index?next=people' }) },
  open(e) { wx.navigateTo({ url: '/people/person/index?id=' + encodeURIComponent(e.currentTarget.dataset.id) }) },
  approve(e) { wx.navigateTo({ url: '/people/add/index?request=' + encodeURIComponent(e.currentTarget.dataset.id) }) },
  // 不通过：点一下选原因；选“其他”可以补充说明，不写也按“其他”提交（服务端要求必须有原因）。
  reject(e) {
    const item = this.data.applications.find(row => row.request_id === e.currentTarget.dataset.id)
    if (!item || this.data.busyId) return
    wx.showActionSheet({
      itemList: REJECT_REASONS,
      success: res => {
        const index = res ? res.tapIndex : -1
        if (index === 0 || index === 1) return this.sendReject(item, REJECT_REASONS[index])
        if (index !== 2) return
        wx.showModal({
          title: '不通过的原因', editable: true, placeholderText: '可以补充说明，也可以不写', confirmText: '不通过',
          success: r => { if (r && r.confirm) return this.sendReject(item, String(r.content || '').trim() || '其他') }
        })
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
    } catch (error) { if (!this.hidden) this.actionError(error) }
    finally { if (!this.hidden) this.setData({ busyId: '' }) }
  }
})
