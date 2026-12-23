// 人员管理名单：待批准（先露 3 条）+ 在用 / 已停用 + 名单（新加入的在最前，往下滑接着取）+ 添加人员。场长只会拿到本基地的人，越界由服务端拒绝。
const f = require('../../services/farm')
const P = require('../../services/people')
const { createList, listEvents, blank } = require('../../services/list-view')
// 已停用 = 停用的（SUSPENDED）+ 已离开的（LEFT，也显示为已停用）；服务端一次只能筛一种，读完一种接着读下一种。
const STATES = { ACTIVE: ['ACTIVE'], STOPPED: ['SUSPENDED', 'LEFT'] }
const REJECT_REASONS = ['不是本基地的人', '信息不全', '其他（可补充说明）']
const FEW = 3
// 读一批：当前一种状态读完了就接着读下一种。游标里记着读到第几种：“1:后端游标”。
async function fetchMembers({ q, values, sort, limit, cursor }) {
  const { state, ...rest } = values, statuses = STATES[state] || STATES.ACTIVE, at = cursor ? cursor.indexOf(':') : -1
  let index = at < 0 ? 0 : Number(cursor.slice(0, at)), next = at < 0 ? '' : cursor.slice(at + 1), items = []
  for (;;) {
    const result = await P.api.members(f, { ...rest, q, status: statuses[index], sort, limit, cursor: next })
    items = items.concat(result.items || [])
    if (result.has_more) return { items, next_cursor: index + ':' + (result.next_cursor || '') }
    if (index + 1 >= statuses.length) return { items }
    index += 1; next = ''
    if (items.length) return { items, next_cursor: index + ':' }
  }
}
Page({
  ...listEvents,
  data: { session: {}, loading: false, error: '', allowed: false, authority: { pendingCount: 0 }, applications: [], pendingCount: 0, pendingOpen: false, members: blank(), busyId: '', noStations: false, isPlatform: false },
  onShow() {
    this.hidden = false
    // 从“添加人员”回来：回到“在用”、清掉搜索和筛选、回到顶部，刚加的人在最上面。
    if (this.fromAdd) { this.fromAdd = false; this.setup(); if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 0 }) }
    if (!this.members) this.setup()
    return this.reload()
  },
  onHide() { this.hidden = true; this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.onHide(); if (this.members) this.members.stop() },
  onReachBottom() { if (this.data.allowed) return this.members.more() },
  setup() {
    if (this.members) { this.members.stop(); this.setData({ members: blank() }) }
    const page = this
    this.members = createList(this, 'members', {
      name: '人员', unit: '人', id: 'membership_id', cursorOnly: true, search: '姓名、手机号后四位',
      scope: () => { const s = f.session.snapshot(); return [s.userId, s.organizationId, s.generation].join('|') },
      filters: [
        { key: 'state', label: '状态', kind: 'tabs', all: false, initial: 'ACTIVE', always: true, options: [{ value: 'ACTIVE', label: '在用' }, { value: 'STOPPED', label: '已停用' }] },
        { key: 'role_code', label: '职责', options: P.roleOptions(P.koiOf(f)) },
        { key: 'station_id', label: '基地', options: this.stations || [] },
      ],
      sorts: [{ key: '-joined_at', label: '新加入的在前' }, { key: 'name', label: '按姓名' }],
      load: fetchMembers, view: m => P.memberView(m, P.koiOf(f)), errorText: f.displayError,
      onError: error => { if (!this.hidden && error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error) },
      get empty() { return page.members.values.state === 'STOPPED' ? '没有已停用的人' : page.data.noStations ? '还没有人员' : '还没有人员。点“添加人员”把第一个人加进来。' },
    })
  },
  async reload() {
    if (!f.requireCompany(this)) return
    const sequence = this.sequence = (this.sequence || 0) + 1, scope = f.session.snapshot()
    const active = () => !this.hidden && sequence === this.sequence && f.session.matches(scope)
    // 平台超级管理员从平台“人员”入口进来（会话带平台管理员身份）：给“换公司”。看过的名单还在时不出“正在读取”，免得往下顶
    this.setData({ loading: !this.data.allowed, busyId: '', error: '', isPlatform: !!(this.data.session || {}).adminUserId })
    try {
      const authority = await P.api.authority(f)
      if (!active()) return
      if (authority.kind === 'NONE') { this.setData({ allowed: false, loading: false, error: '当前账号没有人员管理权限' }); return }
      // 场长名下没有基地：添加人员会卡在选范围，直接说明并收起添加入口。
      const noStations = authority.kind === 'STATION_MANAGER' && !authority.allCompany && !authority.stationIds.length
      this.setData({ allowed: true, authority, noStations, loading: false })
      await Promise.all([this.members.refresh(), this.readPending(active), this.readStations(authority, scope, active)])
    } catch (error) { if (active()) f.error(this, error) }
  },
  async readPending(active) {
    try { const rows = await P.api.pending(f); if (active()) { this.applications = rows; this.paintPending() } } catch (error) { if (active()) f.error(this, error) }
  },
  // 筛基地的选项：一家公司读一次；只有一个基地就不用筛，读不到不影响名单
  async readStations(authority, scope, active) {
    if (this.stationsOf === scope.organizationId) return
    try {
      const rows = await P.api.stations(f, authority)
      if (!active()) return
      this.stationsOf = scope.organizationId
      this.stations = rows.length > 1 ? rows.map(s => ({ value: s.station_id, label: s.name })) : []
      this.members.options('station_id', this.stations)
    } catch (_) { /* 下次进来再读 */ }
  },
  paintPending() { const rows = this.applications || []; this.setData({ pendingCount: rows.length, applications: this.data.pendingOpen ? rows : rows.slice(0, FEW) }) },
  togglePending() { this.setData({ pendingOpen: !this.data.pendingOpen }); this.paintPending() },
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
    const item = (this.applications || []).find(row => row.request_id === e.currentTarget.dataset.id)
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
      if (!f.session.matches(scope)) return
      // 只去掉这一条，名单和位置都不动
      this.applications = this.applications.filter(row => row.request_id !== item.request_id)
      this.paintPending()
      if (!this.hidden) wx.showToast({ title: '已不通过', icon: 'none' })
    } catch (error) { if (!this.hidden) this.actionError(error) }
    finally { if (!this.hidden) this.setData({ busyId: '' }) }
  }
})
