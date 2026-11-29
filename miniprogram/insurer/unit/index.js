// 保险塘 / 地块详情：先读档案，再按开放的种类一块一块各自读取；某一块读取失败只影响这一块（可单独重试）。
// 只读页面：没有任何填写、处理、编辑入口。某一块接口 404 只是这一块看不到，不会退回登录页。
const s = require('../shared')
const v = require('./view')

const home = unit => '/units/' + encodeURIComponent(unit.unit_id)
const failText = error => (s.f.displayError ? s.f.displayError(error) : '') || '读取失败，请重试'

// 每一块怎么读：返回这一块 ready 时的内容。之后加的块（现场照片、报告和检测资料）在这里补一项、在 wxml 补一个同名模板。
const LOADERS = {
  PROFILE: async (ctx, unit) => v.profileView(unit),
  READINGS: async (ctx, unit) => ({ ...v.readingsView(await ctx.api.get(home(unit) + '/readings')), chosen: '', range: '24h', series: null }),
  DEVICES: async (ctx, unit) => v.devicesView(await ctx.api.get(home(unit) + '/devices')),
  ALERTS: async (ctx, unit) => v.alertsView(await ctx.api.get(home(unit) + '/alerts?state=open'), unit.unit_id),
  AI: async (ctx, unit) => v.aiView(await ctx.api.get(home(unit) + '/ai')),
  RECORDS: async (ctx, unit) => ({ ...v.recordsView(await ctx.api.get(home(unit) + '/records')), more: false, moreError: '' }),
  WEATHER: async (ctx, unit) => v.weatherSectionView(await ctx.api.get(home(unit) + '/weather')),
}
// 不是塘口的单元，这几类不发请求，直接显示“暂无数据”。
const skipped = (unit, code) => unit.unit_type !== 'POND' && s.POND_ONLY.includes(code)

const base = s.define({ head: null, order: [], sections: {}, ranges: v.RANGES }, async function (ctx) {
  let unit
  try { unit = await ctx.api.get('/units/' + encodeURIComponent(this.unitId || '')) }
  catch (error) { ctx.set({ head: null, order: [], sections: {} }); throw error }
  const order = v.sectionOrder(unit).filter(code => LOADERS[code])
  const sections = {}
  for (const code of order) sections[code] = { state: skipped(unit, code) ? 'none' : 'loading', title: v.TITLES[code] }
  this.unit = unit
  this.seriesTicket = (this.seriesTicket || 0) + 1
  ctx.set({ head: v.profileView(unit), order, sections })
  await Promise.all(order.filter(code => sections[code].state === 'loading').map(code => this.loadSection(code)))
})

Page({
  ...base,
  onLoad(options) { this.unitId = (options && options.unit_id) || '' },

  async loadSection(code) {
    const ctx = this.ctx, unit = this.unit, title = v.TITLES[code]
    if (!ctx || !unit || !LOADERS[code] || skipped(unit, code)) return
    const key = 'sections.' + code
    ctx.set({ [key]: { state: 'loading', title } })
    try { const body = await LOADERS[code](ctx, unit); ctx.set({ [key]: { ...body, state: 'ready', title } }) }
    catch (error) { ctx.set({ [key]: { state: 'error', title, error: failText(error) } }) }
  },
  retrySection(e) { const code = e.currentTarget.dataset.code, now = this.data.sections[code]; if (now && now.state === 'error') return this.loadSection(code) },

  // 读数：点一路展开它的曲线，再点一次收起；可切“近 24 小时 / 近 7 天”。
  pickReading(e) {
    const key = e.currentTarget.dataset.key, now = this.data.sections.READINGS
    if (!this.ctx || !now || now.state !== 'ready') return
    if (now.chosen === key) { this.seriesTicket = (this.seriesTicket || 0) + 1; this.ctx.set({ 'sections.READINGS.chosen': '', 'sections.READINGS.series': null }); return }
    this.ctx.set({ 'sections.READINGS.chosen': key, 'sections.READINGS.range': '24h' })
    return this.loadSeries()
  },
  pickRange(e) {
    const range = e.currentTarget.dataset.range, now = this.data.sections.READINGS
    if (!this.ctx || !now || !now.chosen || now.range === range || !v.RANGES.some(r => r.code === range)) return
    this.ctx.set({ 'sections.READINGS.range': range })
    return this.loadSeries()
  },
  retrySeries() { return this.loadSeries() },
  async loadSeries() {
    const ctx = this.ctx, now = this.data.sections.READINGS
    if (!ctx || !now || !now.chosen) return
    const ticket = this.seriesTicket = (this.seriesTicket || 0) + 1
    const set = series => { if (ticket === this.seriesTicket) ctx.set({ 'sections.READINGS.series': series }) }
    set({ state: 'loading' })
    try { set(v.seriesView(await ctx.api.get(home(this.unit) + '/readings/series?channel_key=' + encodeURIComponent(now.chosen) + '&range=' + now.range))) }
    catch (error) { set({ state: 'error', error: failText(error) }) }
  },

  // 预警：点一条进详情；底部进这口塘已结束的预警。
  openAlert(e) { const url = e.currentTarget.dataset.url; if (url) wx.navigateTo({ url }) },
  openEnded(e) { const url = e.currentTarget.dataset.url; if (url) wx.navigateTo({ url }) },

  // 养殖记录：按 next_cursor 接着读，追加到时间线后面。
  async loadMoreRecords() {
    const ctx = this.ctx, now = this.data.sections.RECORDS
    if (!ctx || !now || now.state !== 'ready' || now.more || !now.nextCursor) return
    ctx.set({ 'sections.RECORDS.more': true, 'sections.RECORDS.moreError': '' })
    try {
      const next = v.recordsView(await ctx.api.get(home(this.unit) + '/records?cursor=' + encodeURIComponent(now.nextCursor)))
      ctx.set({ 'sections.RECORDS.events': now.events.concat(next.events), 'sections.RECORDS.nextCursor': next.nextCursor, 'sections.RECORDS.more': false })
    } catch (error) { ctx.set({ 'sections.RECORDS.more': false, 'sections.RECORDS.moreError': failText(error) }) }
  },
})
