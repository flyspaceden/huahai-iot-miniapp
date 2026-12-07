// 保险预警列表。两种用法：
// 不带参数是底部“预警”页（跨公司，最多 50 条）；带 unit_id 是某口塘的预警（不放底部切换，“已结束”可以加载更多）。
// 只读：没有认领、处理、备注的入口。
const s = require('../shared')
const view = require('./view')
const DETAIL = '/insurer/alerts/detail/index'
const MORE_HINT = '只显示最近 50 条，更早的请到对应的塘或地块里看'
const enc = encodeURIComponent
const rows = result => (result && Array.isArray(result.items) ? result.items : []).map(row => view.rowView(row))

const base = s.define({ unitId: '', title: '预警', withTabs: true, state: 'open', items: [], cursor: '', moreHint: '', loadingMore: false, moreError: '' }, async function (ctx) {
  const unitId = this.data.unitId, state = this.data.state
  if (!unitId) {
    const result = await ctx.api.get('/alerts?state=' + state)
    ctx.set({ items: rows(result), cursor: '', moreHint: result && result.more ? MORE_HINT : '', moreError: '' })
    return
  }
  const result = await ctx.api.get('/units/' + enc(unitId) + '/alerts?state=' + state)
  ctx.set({ items: rows(result), cursor: state === 'ended' && result && result.next_cursor || '', moreHint: '', moreError: '' })
})

Page({
  ...base,
  onLoad(options) {
    const unitId = options && options.unit_id ? String(options.unit_id) : ''
    // 单塘预警：标题带塘名（塘详情跳过来时带 unit_name）；没有塘名只写“预警”
    let unitName = unitId && options.unit_name ? String(options.unit_name) : ''
    try { unitName = decodeURIComponent(unitName) } catch (_) {}
    unitName = unitName.trim()
    const title = unitName ? unitName + ' · 预警' : '预警'
    this.setData({ unitId, withTabs: !unitId, title })
    if (unitName && typeof wx.setNavigationBarTitle === 'function') { try { wx.setNavigationBarTitle({ title }) } catch (_) {} }
  },
  onShow() {
    if (!this.data.unitId && typeof wx.hideHomeButton === 'function') { try { wx.hideHomeButton() } catch (_) {} }
    return base.onShow.call(this)
  },
  switchState(event) {
    const state = event.currentTarget.dataset.state
    if ((state !== 'open' && state !== 'ended') || state === this.data.state) return
    this.setData({ state, items: [], cursor: '', moreHint: '', moreError: '', loadingMore: false })
    return this.reload()
  },
  async loadMore() {
    const ctx = this.ctx, { unitId, state, cursor } = this.data
    if (!ctx || !unitId || state !== 'ended' || !cursor || this.data.loadingMore || this.data.loading) return
    const still = () => ctx === this.ctx && ctx.active() && this.data.state === state && this.data.cursor === cursor
    this.setData({ loadingMore: true, moreError: '' })
    try {
      const result = await ctx.api.get('/units/' + enc(unitId) + '/alerts?state=ended&cursor=' + enc(cursor))
      if (!still()) return
      this.setData({ items: this.data.items.concat(rows(result)), cursor: result && result.next_cursor || '' })
    } catch (error) {
      if (still()) this.setData({ moreError: s.f.displayError ? s.f.displayError(error) : '读取失败，请重试' })
    } finally {
      if (ctx === this.ctx) this.setData({ loadingMore: false })
    }
  },
  open(event) {
    const { unit, id } = event.currentTarget.dataset
    if (!unit || !id) return
    wx.navigateTo({ url: DETAIL + '?unit_id=' + enc(unit) + '&alert_id=' + enc(id) })
  },
})
