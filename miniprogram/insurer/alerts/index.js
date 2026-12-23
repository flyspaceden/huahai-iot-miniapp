// 保险预警列表。两种用法：
// 不带参数是底部“预警”页（跨公司，接口最多给 50 条、不能往下取，在本机筛）；
// 带 unit_id 是某口塘的预警（不放底部切换）：进行中一次给全，已结束的滑到底接着取。
// 只读：没有认领、处理、备注的入口。进行中、已结束各一个列表，切换时各自的条件都留着。
const s = require('../shared')
const { createList, listEvents, blank } = require('../../services/list-view')
const view = require('./view')
const DETAIL = '/insurer/alerts/detail/index'
const MORE_HINT = '只显示最近 50 条，更早的请到对应的塘或地块里看'
const enc = encodeURIComponent
const LISTS = { open: 'openList', ended: 'endedList' }

const base = s.define({ unitId: '', title: '预警', withTabs: true, state: 'open', openList: blank(), endedList: blank(), moreHint: '' }, async function (ctx) {
  const { unitId, state } = this.data, list = this[LISTS[state]]
  if (unitId && state === 'ended') return list.refresh()
  list.wait()
  const result = await ctx.api.get((unitId ? '/units/' + enc(unitId) : '') + '/alerts?state=' + state)
  if (!ctx.active()) return
  const rows = result && Array.isArray(result.items) ? result.items : []
  for (const [key, options] of Object.entries(view.optionsOf(rows, list.values))) list.options(key, options)
  list.set(rows)
  ctx.set({ moreHint: !unitId && result && result.more ? MORE_HINT : '' })
})

Page({
  ...base,
  ...listEvents,
  onLoad(options) {
    const unitId = options && options.unit_id ? String(options.unit_id) : ''
    // 单塘预警：标题带塘名（塘详情跳过来时带 unit_name）；没有塘名只写“预警”
    let unitName = unitId && options.unit_name ? String(options.unit_name) : ''
    try { unitName = decodeURIComponent(unitName) } catch (_) {}
    unitName = unitName.trim()
    const title = unitName ? unitName + ' · 预警' : '预警'
    this.setData({ unitId, withTabs: !unitId, title })
    if (unitName && typeof wx.setNavigationBarTitle === 'function') { try { wx.setNavigationBarTitle({ title }) } catch (_) {} }
    const common = { name: '预警', id: 'alert_id', view: row => view.rowView(row), scope: s.scopeKey }
    const local = {
      ...common, search: unitId ? '' : '搜塘、地块、基地', text: row => [row.unit_name, row.station_name, row.organization_name], reload: () => this.reload(),
      filters: [
        { key: 'station', label: '基地', of: view.stationOf },
        { key: 'unit', label: '塘 / 地块', of: row => view.isWeather(row) ? '' : row.unit_id },
        { key: 'severity', label: '严重程度', of: view.severityOf },
        { key: 'kind', label: '类型', of: view.kindOf },
      ].slice(unitId ? 2 : 0),
    }
    const severe = { key: 'severe', label: '严重的在前', by: row => row.severity === 'CRITICAL' ? 0 : 1 }, latest = { key: '-opened', label: '最近的在前', by: row => row.opened_at }
    this.openList = createList(this, 'openList', { ...local, sorts: [severe, latest] })
    this.endedList = createList(this, 'endedList', unitId
      ? { ...common, cursorOnly: true, errorText: s.f.displayError, load: ({ cursor }) => this.ctx.api.get('/units/' + enc(unitId) + '/alerts?state=ended' + (cursor ? '&cursor=' + enc(cursor) : '')) }
      : { ...local, sorts: [latest, severe] })
  },
  onShow() {
    if (!this.data.unitId && typeof wx.hideHomeButton === 'function') { try { wx.hideHomeButton() } catch (_) {} }
    return base.onShow.call(this)
  },
  onHide() { this.openList.stop(); this.endedList.stop(); return base.onHide.call(this) },
  onUnload() { return this.onHide() },
  onReachBottom() { return this[LISTS[this.data.state]].more() },
  switchState(event) {
    const state = event.currentTarget.dataset.state
    if (!LISTS[state] || state === this.data.state) return
    this.setData({ state, moreHint: '' })
    return this.reload()
  },
  open(event) {
    const { unit, id } = event.currentTarget.dataset
    if (!unit || !id) return
    wx.navigateTo({ url: DETAIL + '?unit_id=' + enc(unit) + '&alert_id=' + enc(id) })
  },
})
