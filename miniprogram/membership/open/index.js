// AI 会员 · 开通 / 续费 / 加塘 / 加量：只给后台回 can_manage 的公司最高权限；不是就回总览，不发其他请求。
// 价格全听后台报价：勾选、周期变了 300 毫秒后重新报价；报价回来时选择已经变了就丢掉，只显示当前选择的报价。
// 进页面生成一个 client_command_id，提交期间按钮禁用；提交失败后改了选择就换一个新的 id。
const f = require('../../services/farm')
const ms = require('../../services/membership')
const { displayError } = require('../../services/labels')
const { createList, listEvents, blank } = require('../../services/list-view')

const KINDS = ['OPEN', 'RENEW', 'ADD_OBJECT', 'ADDON']
const TITLE = { OPEN: '开通 AI 会员', RENEW: '续费 AI 会员', ADD_OBJECT: '加塘或地块', ADDON: '加量' }
// 后台一次最多收这么多个
const MAX_OBJECTS = 1000
const PRICE = { listText: '', discountText: '', payableText: '' }

Page({
  ...listEvents,
  data: {
    kind: '', title: '', loading: false, loaded: false, error: '', errorDetail: '',
    list: blank(), total: 0, count: 0, summaryText: '', namesText: '', all: { count: 0 }, usesCycle: false, cycle: 'MONTH',
    tiers: [], tier: null, quoting: false, quoteError: '', requote: false, ...PRICE,
    canSubmit: false, submitting: false, submitError: '', conflict: false,
  },
  onLoad(query) {
    this.query = query || {}
    this.commandId = f.uuid()
    this.picked = new Set()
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
  onReachBottom() { if (this.list) this.list.more() },
  onUnload() { this.gone = true; this.quoteSeq = (this.quoteSeq || 0) + 1; clearTimeout(this.timer) },
  active(scope) { return !this.gone && f.session.matches(scope) },
  restart() {
    this.quoteSeq = (this.quoteSeq || 0) + 1; clearTimeout(this.timer)
    this.commandId = f.uuid(); this.attempted = false; this.picked = new Set(); this.rows = []
    this.setData({ loaded: false, list: blank(), total: 0, count: 0, summaryText: '', namesText: '', all: { count: 0 }, tiers: [], tier: null, quoting: false, quoteError: '', requote: false, ...PRICE, canSubmit: false, submitError: '', conflict: false })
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
      const items = objects && Array.isArray(objects.items) ? objects.items : []
      // 续费默认勾上已开通的
      if (kind === 'RENEW') this.picked = new Set(items.filter(item => item.verified === true && item.entitled === true).map(item => item.unit_id))
      this.setData({ kind, title: TITLE[kind], usesCycle: kind !== 'ADD_OBJECT', loaded: true })
      this.show(items)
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
    const ids = this.chosen().map(row => row.id)
    return kind === 'ADD_OBJECT' ? { kind, object_ids: ids } : { kind, cycle: this.data.cycle, object_ids: ids }
  },
  // 勾上的都记在 picked 里，和搜索、筛选、画了几行无关；报价和提交一律按它算
  chosen() { return (this.rows || []).filter(row => !row.disabled && this.picked.has(row.id)) },
  // 建勾选列表：公司有两个以上基地才显示、才能筛基地；老后台不给基地名时照旧
  show(items) {
    const rows = this.rows = ms.pickView(items, [], this.kind).rows
    const bases = [...new Set(rows.map(row => row.base).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true })), many = bases.length > 1
    const ponds = rows.filter(row => !row.field).length
    const option = (value, label) => ({ value, label })
    this.list = createList(this, 'list', {
      name: '塘或地块', unit: '个', search: many ? '名称、基地' : '名称',
      text: row => [row.name, many ? row.base : ''],
      empty: '还没有勾选',
      filters: [
        { key: 'picked', label: '已选', kind: 'tabs', options: [option('1', '只看已选')], of: row => !row.disabled && this.picked.has(row.id) ? '1' : '' },
        { key: 'base', label: '基地', options: many ? bases.map(base => option(base, base)) : [], of: row => row.base },
        { key: 'type', label: '类型', options: ponds && ponds < rows.length ? [option('POND', '塘'), option('FIELD', '地块')] : [], of: row => row.field ? 'FIELD' : 'POND' },
        { key: 'state', label: '开通情况', options: this.kind === 'ADD_OBJECT' ? [] : [option('on', '已开通'), option('off', '还没开通'), option('wait', '待平台核定')], of: row => row.disabled ? 'wait' : row.entitled ? 'on' : 'off' },
      ],
      sorts: many ? [{ key: 'base', label: '按基地', by: row => row.base }, { key: 'name', label: '按名称', by: row => row.name }] : [{ key: 'given', label: '默认顺序' }, { key: 'name', label: '按名称', by: row => row.name }],
      view: row => ({ id: row.id, name: row.name, sub: [many ? row.base : '', row.disabled ? row.hint : row.sub].filter(Boolean).join(' · '), priceText: row.priceText, disabled: row.disabled, checked: !row.disabled && this.picked.has(row.id) }),
    })
    this.many = many
    this.list.set(rows)
    this.setData({ total: rows.length })
  },
  // 全选按钮管哪些：没筛就是全部能办的，筛了就只是符合条件的（含还没滑到的）
  selectable() { return this.list ? this.list.matched.filter(row => !row.disabled) : [] },
  paintAll() {
    if (!this.list) return
    const rows = this.selectable(), narrow = !!(this.list.q || Object.keys(this.list.values).length), done = rows.length > 0 && rows.every(row => this.picked.has(row.id))
    this.setData({ all: { count: rows.length, done, text: (done ? '取消' : '全选') + (narrow ? '符合条件的 ' : '能办理的 ') + rows.length + ' 个' } })
  },
  changeList(e) { listEvents.changeList.call(this, e); this.paintAll() },
  tapListFoot(e) { listEvents.tapListFoot.call(this, e); this.paintAll() },
  toggleAll() {
    if (this.submitting) return
    const rows = this.selectable(), done = rows.every(row => this.picked.has(row.id))
    if (!rows.length) return
    rows.forEach(row => done ? this.picked.delete(row.id) : this.picked.add(row.id))
    this.list.set(this.rows)
    this.refresh()
  },
  // “已选”里点名：同名的带上基地名，免得分不清；多了只写前三个
  chosenNames(rows) {
    const times = {}
    this.rows.forEach(row => { times[row.name] = (times[row.name] || 0) + 1 })
    const names = rows.slice(0, 3).map(row => row.name + (this.many && times[row.name] > 1 && row.base ? '（' + row.base + '）' : ''))
    return names.join('、') + (rows.length > names.length ? ' 等' : '')
  },
  // 选择变了：作废在途报价、清掉旧价格，有勾选时防抖后重新报价。列表不在这里重画
  refresh() {
    const chosen = this.chosen(), count = chosen.length, fields = chosen.filter(row => row.field).length, ponds = count - fields
    const units = chosen.reduce((sum, row) => sum + row.units, 0), over = count > MAX_OBJECTS
    const summaryText = count ? '已选 ' + [ponds ? ponds + ' 口塘' : '', fields ? fields + ' 个地块' : ''].filter(Boolean).join('、') + ' · ' + units + ' 单元' : ''
    this.changed()
    this.setData({ count, summaryText, namesText: count ? this.chosenNames(chosen) : '', ...PRICE, quoteError: over ? '一次最多办 ' + MAX_OBJECTS + ' 个，请去掉 ' + (count - MAX_OBJECTS) + ' 个，分两次办' : '', requote: false, quoting: count > 0 && !over, canSubmit: false })
    this.paintAll()
    clearTimeout(this.timer)
    if (count > 0 && !over) this.timer = setTimeout(() => this.requestQuote(), 300)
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
    const index = this.data.list.items.findIndex(item => item.id === id), row = this.data.list.items[index]
    if (!row || row.disabled || this.submitting) return
    const checked = !this.picked.delete(id)
    if (checked) this.picked.add(id)
    // 只改这一行和“只看已选”的个数；正在只看已选时，刚去掉的先留在原处，点错了能点回来
    const change = { ['list.items[' + index + '].checked']: checked }
    if (this.data.list.bar.tabs.length) change['list.bar.tabs[0].options[0].count'] = this.chosen().length
    this.setData(change)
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
