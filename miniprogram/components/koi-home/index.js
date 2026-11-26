const f = require('../../services/farm')
const { displayError } = require('../../services/labels')
const koi = require('../../services/koi')

// 锦鲤公司的工作台：预警入口、鱼池切换、今日摘要、提示条、四组水质格子。
// 每次读取都记下账号/公司快照和序号，账号公司已切或又发起了新读取时丢弃旧结果。
Component({
  properties: {
    alertCount: { type: Number, value: 0 },
  },
  data: { loading: false, error: '', empty: false, pools: [], unitId: '', unitName: '', groups: [], summary: null, summaryHint: '', notices: [], canManual: false, boardLoading: false },
  lifetimes: {
    detached() { this.gone = true; this.sequence = (this.sequence || 0) + 1 },
  },
  methods: {
    // 首页 reload / 下拉刷新调这里：先读鱼池列表，再读当前鱼池的看板。
    async reload() {
      const sequence = this.sequence = (this.sequence || 0) + 1, scope = f.session.snapshot()
      const active = () => !this.gone && sequence === this.sequence && f.session.matches(scope)
      this.setData({ loading: true, error: '' })
      try {
        const result = await koi.api.pools(f)
        if (!active()) return
        const pools = f.items(result).map(p => ({ unit_id: p.unit_id, name: p.name || '未命名鱼池', warn: Number(p.warn_count) || 0, danger: Number(p.danger_count) || 0 }))
        const unitId = koi.recallPool(scope.organizationId, pools)
        if (!unitId) { this.setData({ pools: [], unitId: '', unitName: '', empty: true, groups: [], summary: null, summaryHint: '', notices: [], loading: false }); return }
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
      this.setData({ unitId, unitName: pool.name || '', boardLoading: true, error: '', ...(changed ? { groups: [], summary: null, summaryHint: '', notices: [], canManual: false } : {}) })
      try {
        const board = await koi.api.board(f, unitId)
        if (!active()) return
        const view = koi.boardView(board)
        koi.rememberPool(scope.organizationId, unitId)
        this.setData({ ...view, unitName: (board.unit && board.unit.name) || pool.name || '', canManual: board.can_submit_manual === true })
      } catch (error) {
        if (active()) this.fail(error)
      } finally {
        if (active()) this.setData({ boardLoading: false })
      }
    },
    fail(error) {
      this.setData({ error: displayError(error), loading: false })
      // 登录失效等情况交给统一的错误处理（会回登录页）。
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
    },
    switchPool(e) {
      const id = e.currentTarget.dataset.id
      if (!id || id === this.data.unitId || this.data.loading || this.data.boardLoading) return
      const sequence = this.sequence = (this.sequence || 0) + 1
      return this.loadBoard(id, sequence, f.session.snapshot())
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
