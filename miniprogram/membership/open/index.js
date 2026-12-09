// AI 会员 · 开通 / 续费 / 加塘 / 加量：只给后台回 can_manage 的公司最高权限；不是就回总览，不发其他请求。
// 价格全听后台报价：勾选、周期变了 300 毫秒后重新报价；报价回来时选择已经变了就丢掉，只显示当前选择的报价。
// 进页面生成一个 client_command_id，提交期间按钮禁用；提交失败后改了选择就换一个新的 id。
const f = require('../../services/farm')
const ms = require('../../services/membership')
const { displayError } = require('../../services/labels')

const KINDS = ['OPEN', 'RENEW', 'ADD_OBJECT', 'ADDON']
const TITLE = { OPEN: '开通 AI 会员', RENEW: '续费 AI 会员', ADD_OBJECT: '加塘或地块', ADDON: '加量' }
const PRICE = { listText: '', discountText: '', payableText: '' }

Page({
  data: {
    kind: '', title: '', loading: false, loaded: false, error: '', errorDetail: '',
    rows: [], count: 0, summaryText: '', usesCycle: false, cycle: 'MONTH',
    tiers: [], tier: null, quoting: false, quoteError: '', requote: false, ...PRICE,
    canSubmit: false, submitting: false, submitError: '', conflict: false,
  },
  onLoad(query) {
    this.query = query || {}
    this.commandId = f.uuid()
    this.picked = []
    return this.load()
  },
  // 回到本页（第一次显示除外）照“我的申请”再核对一次：换了账号或公司就整页重读；
  // 同一账号再读一次总览，已经不能办理就回去
  onShow() {
    if (!this.shown) { this.shown = true; return }
    if (this.submitting) return
    if (!this.scope || !f.session.matches(this.scope)) return this.restart()
    return this.recheck(this.scope)
  },
  onUnload() { this.gone = true; this.quoteSeq = (this.quoteSeq || 0) + 1; clearTimeout(this.timer) },
  active(scope) { return !this.gone && f.session.matches(scope) },
  restart() {
    this.quoteSeq = (this.quoteSeq || 0) + 1; clearTimeout(this.timer)
    this.commandId = f.uuid(); this.attempted = false; this.picked = []; this.items = []
    this.setData({ loaded: false, rows: [], count: 0, summaryText: '', tiers: [], tier: null, quoting: false, quoteError: '', requote: false, ...PRICE, canSubmit: false, submitError: '', conflict: false })
    return this.load()
  },
  async recheck(scope) {
    try {
      const overview = ms.overviewView(await ms.fetchOverview(f), Date.now())
      if (this.active(scope) && !overview.canManage) this.leave()
    } catch (_) { /* 读不到不打断办理；提交时后台还会再核一次权限 */ }
  },
  async load() {
    if (!f.requireCompany(this)) return
    const scope = this.scope = f.session.snapshot()
    this.setData({ loading: true, error: '', errorDetail: '' })
    try {
      const overview = ms.overviewView(await ms.fetchOverview(f), Date.now())
      if (!this.active(scope)) return
      if (!overview.canManage) return this.leave()
      // 没指定时：付费期中默认续费，其他状态（没开通、试用、赠送、已到期）默认开通
      const kind = this.kind = KINDS.includes(this.query.kind) ? this.query.kind : overview.paid ? 'RENEW' : 'OPEN'
      if (wx.setNavigationBarTitle) wx.setNavigationBarTitle({ title: TITLE[kind] })
      if (kind === 'ADDON') {
        this.setData({ kind, title: TITLE[kind], loaded: true, tiers: ms.ADDON_TIERS.map(ratio => ({ ratio, label: ms.addonText(ratio), payableText: '', discountText: '', listText: '', failed: false })) })
        return this.quoteTiers(scope)
      }
      const objects = await ms.fetchObjects(f)
      if (!this.active(scope)) return
      this.items = objects && Array.isArray(objects.items) ? objects.items : []
      // 续费默认勾上已开通的
      if (kind === 'RENEW') this.picked = this.items.filter(item => item.verified === true && item.entitled === true).map(item => item.unit_id)
      this.setData({ kind, title: TITLE[kind], usesCycle: kind !== 'ADD_OBJECT', loaded: true })
      this.refresh()
    } catch (error) {
      if (!this.active(scope)) return
      this.setData({ loaded: false, error: '暂时读不到可以办理的内容', errorDetail: displayError(error) })
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
    } finally { if (this.active(scope)) this.setData({ loading: false }) }
  },
  leave() { wx.navigateBack({ delta: 1, fail: () => wx.redirectTo({ url: ms.OVERVIEW_URL }) }) },
  // 当前选择对应的报价请求（不带 client_command_id）
  payload() {
    const kind = this.kind
    if (kind === 'ADDON') return { kind, addon_ratio: this.data.tier }
    const ids = this.data.rows.filter(row => row.checked).map(row => row.id)
    return kind === 'ADD_OBJECT' ? { kind, object_ids: ids } : { kind, cycle: this.data.cycle, object_ids: ids }
  },
  // 选择变了：重算列表、作废在途报价、清掉旧价格，有勾选时防抖后重新报价
  refresh() {
    const view = ms.pickView(this.items, this.picked, this.kind)
    const checked = new Set(view.rows.filter(row => row.checked).map(row => row.id))
    const chosen = (this.items || []).filter(item => checked.has(item.unit_id))
    const ponds = chosen.filter(item => item.unit_type !== 'FIELD').length, fields = chosen.length - ponds
    const units = chosen.reduce((sum, item) => sum + (Number.isInteger(item.units) ? item.units : 0), 0)
    const summaryText = chosen.length ? '已选 ' + [ponds ? ponds + ' 口塘' : '', fields ? fields + ' 个地块' : ''].filter(Boolean).join('、') + ' · ' + units + ' 单元' : ''
    this.changed()
    this.setData({ rows: view.rows, count: view.count, summaryText, ...PRICE, quoteError: '', requote: false, quoting: view.count > 0, canSubmit: false })
    clearTimeout(this.timer)
    if (view.count > 0) this.timer = setTimeout(() => this.requestQuote(), 300)
  },
  changed() {
    this.quoteSeq = (this.quoteSeq || 0) + 1
    // 失败过的提交之后改了选择，就是另一次申请，换新的 id
    if (this.attempted) { this.commandId = f.uuid(); this.attempted = false }
    this.setData({ submitError: '', conflict: false })
  },
  async requestQuote() {
    const seq = this.quoteSeq = (this.quoteSeq || 0) + 1, scope = this.scope
    const current = () => seq === this.quoteSeq && this.active(scope)
    // 账号或公司已切换（防抖期间）就不发
    if (!current()) return
    this.setData({ quoting: true, quoteError: '', requote: false })
    try {
      const value = await ms.quote(f, this.payload())
      if (!current()) return
      this.setData({ ...ms.quoteView(value), quoting: false, canSubmit: !this.submitting })
    } catch (error) {
      if (!current()) return
      this.setData({ ...PRICE, quoting: false, quoteError: displayError(error, '暂时算不出价格，请稍后重试'), requote: true })
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
    }
  },
  // 加量两个档位各自报价；档位的请求固定，不会过期
  async quoteTiers(scope) {
    if (!this.active(scope)) return
    this.tierQuoting = true
    this.setData({ requote: false })
    await Promise.all(this.data.tiers.map(async (tier, index) => {
      try {
        const price = ms.quoteView(await ms.quote(f, { kind: 'ADDON', addon_ratio: tier.ratio }))
        if (this.active(scope)) this.setData({ ['tiers[' + index + ']']: { ...this.data.tiers[index], ...price, failed: false } })
      } catch (error) {
        if (this.active(scope)) this.setData({ ['tiers[' + index + ']']: { ...this.data.tiers[index], failed: true } })
      }
    }))
    this.tierQuoting = false
    if (!this.active(scope)) return
    this.setData({ requote: this.data.tiers.some(tier => tier.failed) })
    this.pickTier()
  },
  // 报价失败后“重新报价”：按当前选择再报一次；加量两个档位都重报
  retryQuote() {
    if (this.submitting || this.data.quoting || this.tierQuoting) return
    if (this.kind === 'ADDON') {
      this.setData({ tiers: this.data.tiers.map(tier => ({ ...tier, failed: false })), quoteError: '' })
      return this.quoteTiers(this.scope)
    }
    if (this.data.count > 0) return this.requestQuote()
  },
  toggle(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset.id
    const row = this.data.rows.find(item => item.id === id)
    if (!row || row.disabled || this.submitting) return
    this.picked = row.checked ? this.picked.filter(item => item !== id) : [...this.picked, id]
    this.refresh()
  },
  pickCycle(e) {
    const cycle = e && e.currentTarget && e.currentTarget.dataset.cycle
    if (!['MONTH', 'YEAR'].includes(cycle) || cycle === this.data.cycle || this.submitting) return
    this.setData({ cycle })
    this.refresh()
  },
  // 不传参数时只按当前档位刷新底部价格
  pickTier(e) {
    if (this.submitting) return
    const ratio = e && e.currentTarget ? Number(e.currentTarget.dataset.ratio) : this.data.tier
    if (e && ratio !== this.data.tier) this.changed()
    const tier = this.data.tiers.find(item => item.ratio === ratio)
    const priced = !!(tier && tier.payableText)
    this.setData({ tier: tier ? ratio : null, listText: priced ? tier.listText : '', discountText: priced ? tier.discountText : '', payableText: priced ? tier.payableText : '', quoteError: tier && tier.failed ? '暂时算不出价格，请稍后重试' : '', canSubmit: priced })
  },
  async submit() {
    if (this.submitting || !this.data.canSubmit) return
    const scope = this.scope
    // 账号或公司已切换：不提交，整页按新公司重读
    if (!this.active(scope)) return this.restart()
    this.submitting = true
    this.attempted = true
    this.setData({ submitting: true, canSubmit: false, submitError: '', conflict: false })
    let done = false
    try {
      await ms.submitOrder(f, this.payload(), this.commandId)
      if (!this.active(scope)) return
      done = true
      wx.redirectTo({ url: ms.ORDERS_URL })
    } catch (error) {
      if (!this.active(scope)) return
      // 409：已有待确认的申请，给“查看我的申请”
      const conflict = !!error && error.status === 409
      this.setData({ submitError: conflict && error.message ? error.message : displayError(error, '提交没有成功，请稍后重试'), conflict })
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
    } finally {
      if (!done) { this.submitting = false; if (this.active(scope)) this.setData({ submitting: false, canSubmit: !!this.data.payableText }) }
    }
  },
  viewOrders() { wx.redirectTo({ url: ms.ORDERS_URL }) },
})
