const f = require('../../services/farm')
const { displayError } = require('../../services/labels')
const koi = require('../../services/koi')

// 锦鲤公司的工作台：预警入口、当前鱼池（点开底部面板再选）、今日摘要、提示条、四组水质格子（可收起）。
// 每次读取都记下账号/公司快照和序号，账号公司已切或又发起了新读取时丢弃旧结果。
const scopeKey = () => { const v = f.session.snapshot(); return [v.userId, v.organizationId, v.generation].join(':') }

// 鱼池列表里每一行要显示的样子：池名 + 状态文字 + 色调
const poolRow = p => { const s = koi.poolStatus(p); return { unit_id: p.unit_id, name: p.name, statusText: s.text, statusTone: s.tone } }

// 给每组格子加上收起时的摘要文字和色调（有危险用危险色，否则注意色）
const withAlerts = groups => (groups || []).map(g => ({ ...g, alertText: koi.groupAlertText(g.tiles), alertTone: (g.tiles || []).some(t => t && t.tone === 'crit') ? 'crit' : 'warn' }))

Component({
  properties: {
    alertCount: { type: Number, value: 0 },
  },
  data: {
    loading: false, error: '', empty: false, pools: [], unitId: '', unitName: '', unitStatus: null, groups: [], summary: null, summaryHint: '', notices: [], canManual: false, boardLoading: false,
    // 鱼池选择面板
    sheetOpen: false, sheetPools: [], poolSearch: false, poolQuery: '', sheetTicket: 0,
    // 各组收起状态：{ core: true } 表示核心指标已收起；不持久化。同一会话内 reload（如从详情返回）和切鱼池都保持，
    // 换账号/换公司（会话快照变了）或组件新建时回到全部展开
    collapsed: {},
  },
  lifetimes: {
    attached() { this.hidden = false; this.unsubscribe = f.session.subscribe ? f.session.subscribe(() => this.closePools()) : null },
    detached() {
      this.gone = true; this.sequence = (this.sequence || 0) + 1
      this.closePools()
      if (this.unsubscribe) { this.unsubscribe(); this.unsubscribe = null }
    },
  },
  pageLifetimes: {
    hide() { this.hidden = true; this.closePools() },
    show() { this.hidden = false },
  },
  methods: {
    // 首页 reload / 下拉刷新调这里：先读鱼池列表，再读当前鱼池的看板。
    async reload() {
      const sequence = this.sequence = (this.sequence || 0) + 1, scope = f.session.snapshot()
      const active = () => !this.gone && sequence === this.sequence && f.session.matches(scope)
      // 鱼池列表要重读，先收起面板；会话变了才把指标组回到全部展开
      this.closePools()
      const key = scopeKey(), sameScope = this.collapseScope === key
      this.collapseScope = key
      this.setData({ loading: true, error: '', ...(sameScope ? {} : { collapsed: {} }) })
      try {
        const result = await koi.api.pools(f)
        if (!active()) return
        const pools = f.items(result).map(p => ({ unit_id: p.unit_id, name: p.name || '未命名鱼池', warn: Number(p.warn_count) || 0, danger: Number(p.danger_count) || 0 }))
        const unitId = koi.recallPool(scope.organizationId, pools)
        if (!unitId) { this.setData({ pools: [], unitId: '', unitName: '', unitStatus: null, empty: true, groups: [], summary: null, summaryHint: '', notices: [], loading: false }); return }
        this.setData({ pools, empty: false })
        await this.loadBoard(unitId, sequence, scope)
      } catch (error) {
        if (active()) this.fail(error)
      } finally {
        if (active()) this.setData({ loading: false })
      }
    },
    async loadBoard(unitId, sequence = this.sequence, scope = f.session.snapshot()) {
      const active = () => !this.gone && sequence === this.sequence && f.session.matches(scope)
      const pool = this.data.pools.find(p => p.unit_id === unitId) || {}
      // 换了鱼池先清掉上一个鱼池的看板，读取失败时不会把旧水质挂在新鱼池名下
      const changed = unitId !== this.data.unitId
      this.setData({ unitId, unitName: pool.name || '', unitStatus: koi.poolStatus(pool), boardLoading: true, error: '', ...(changed ? { groups: [], summary: null, summaryHint: '', notices: [], canManual: false } : {}) })
      try {
        const board = await koi.api.board(f, unitId)
        if (!active()) return
        const view = koi.boardView(board)
        koi.rememberPool(scope.organizationId, unitId)
        this.setData({ ...view, groups: withAlerts(view.groups), unitName: (board.unit && board.unit.name) || pool.name || '', canManual: board.can_submit_manual === true })
      } catch (error) {
        if (active()) this.fail(error)
      } finally {
        if (active()) this.setData({ boardLoading: false })
      }
    },
    fail(error) {
      // 被打断的读取不能让 boardLoading 卡住，否则选池面板再也打不开
      this.setData({ error: displayError(error), loading: false, boardLoading: false })
      // 登录失效等情况交给统一的错误处理（会回登录页）。
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
    },
    // 切到另一口鱼池：读取中、同一口池都不切；新序号让还在路上的旧看板结果作废
    switchTo(id) {
      if (!id || id === this.data.unitId || this.data.loading || this.data.boardLoading) return
      const sequence = this.sequence = (this.sequence || 0) + 1
      return this.loadBoard(id, sequence, f.session.snapshot())
    },

    // ---- 鱼池选择面板（交互参照 components/large-selector） ----
    setTabBarOverlay(open) {
      if (open && !this.pickerTabBar) {
        const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [], page = pages[pages.length - 1]
        this.pickerTabBar = page && typeof page.getTabBar === 'function' ? page.getTabBar() : null
      }
      const bar = this.pickerTabBar
      if (bar && typeof bar.setPickerOpen === 'function') bar.setPickerOpen(this, open)
      if (!open) this.pickerTabBar = null
    },
    // 只有 1 口池不可点；读取中不打开（读取中本来也不让切）
    openPools() {
      const pools = this.data.pools || []
      if (pools.length < 2 || this.hidden || this.gone || this.data.sheetOpen || this.data.loading || this.data.boardLoading) return
      this.setTabBarOverlay(true)
      this.openScope = scopeKey()
      this.sortedPools = koi.sortPools(pools).map(poolRow)
      this.setData({ sheetOpen: true, sheetTicket: (this.data.sheetTicket || 0) + 1, poolSearch: pools.length > koi.POOL_SEARCH_THRESHOLD, poolQuery: '', sheetPools: this.sortedPools })
    },
    closePools() {
      this.openScope = null; this.sortedPools = null
      if (this.data.sheetOpen) this.setData({ sheetOpen: false, sheetPools: [], poolQuery: '', sheetTicket: (this.data.sheetTicket || 0) + 1 })
      this.setTabBarOverlay(false)
    },
    searchPools(e) {
      if (!this.data.sheetOpen) return
      const poolQuery = (e && e.detail && e.detail.value) || ''
      this.setData({ poolQuery, sheetPools: koi.filterPools(this.sortedPools || [], poolQuery) })
    },
    // 点选一口池：面板已关/票号过期/账号公司已切 → 只关闭不切；选当前池只关闭
    pickPool(e) {
      const { id } = e.currentTarget.dataset, ticket = Number(e.currentTarget.dataset.ticket)
      const valid = this.data.sheetOpen && !this.hidden && !this.gone && ticket === this.data.sheetTicket && this.openScope === scopeKey()
      this.closePools()
      if (!valid || !id || id === this.data.unitId) return
      return this.switchTo(id)
    },
    preventPageScroll() {},

    // ---- 指标组收起/展开 ----
    toggleGroup(e) {
      const key = e.currentTarget.dataset.key
      if (!key) return
      const collapsed = { ...(this.data.collapsed || {}) }
      if (collapsed[key]) delete collapsed[key]; else collapsed[key] = true
      this.setData({ collapsed })
    },

    // 点格子一律进指标详情（手工组也是：详情页有“去填数”，先看清最近读数再去填）
    openTile(e) {
      const { key } = e.currentTarget.dataset
      if (!key || !this.data.unitId) return
      f.route('/koi/metric/index' + f.query({ unit_id: this.data.unitId, key }))
    },
    openAlerts() { f.route('/pages/alerts/index') },
    retry() { return this.reload() },
  },
})
