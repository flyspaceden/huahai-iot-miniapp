// 保险塘 / 地块详情：先读档案，再按开放的种类一块一块各自读取；某一块读取失败只影响这一块（可单独重试）。
// 只读页面：没有任何填写、处理、编辑入口。某一块接口 404 只是这一块看不到，不会退回登录页。
const s = require('../shared')
const v = require('./view')
const files = require('../files')
const labFile = require('../../services/lab-file')

const home = unit => '/units/' + encodeURIComponent(unit.unit_id)
const failText = error => (s.f.displayError ? s.f.displayError(error) : '') || '读取失败，请重试'

// 每一块怎么读：返回这一块 ready 时的内容。之后加的块（现场照片、报告和检测资料）在这里补一项、在 wxml 补一个同名模板。
const LOADERS = {
  PROFILE: async (ctx, unit) => v.profileView(unit),
  READINGS: async (ctx, unit) => ({ ...v.readingsView(await ctx.api.get(home(unit) + '/readings'), unit.unit_type), chosen: '', range: '24h', series: null }),
  DEVICES: async (ctx, unit) => v.devicesView(await ctx.api.get(home(unit) + '/devices')),
  ALERTS: async (ctx, unit) => v.alertsView(await ctx.api.get(home(unit) + '/alerts?state=open'), unit.unit_id, unit.name),
  AI: async (ctx, unit) => v.aiView(await ctx.api.get(home(unit) + '/ai')),
  // 塘口是养殖记录，地块是种植记录（同一个接口，地块看 planting）
  RECORDS: async (ctx, unit) => {
    const res = await ctx.api.get(home(unit) + '/records')
    return { ...(unit.unit_type === 'FIELD' ? v.plantingView(res) : v.recordsView(res)), more: false, moreError: '' }
  },
  PHOTOS: async (ctx, unit) => v.photosView(await ctx.api.get(home(unit) + '/photos')),
  // 地块同时读氮磷钾化验值：化验值读失败只在卡片里写“化验值读取失败”，资料列表照常显示；塘口不读。
  DOCUMENTS: async (ctx, unit) => {
    if (unit.unit_type !== 'FIELD') return v.documentsView(await ctx.api.get(home(unit) + '/documents'))
    const [docs, nutrients] = await Promise.all([
      ctx.api.get(home(unit) + '/documents'),
      ctx.api.get(home(unit) + '/soil-nutrients').then(v.nutrientsView, () => v.nutrientsFailed()),
    ])
    return v.documentsView(docs, nutrients)
  },
  WEATHER: async (ctx, unit) => v.weatherSectionView(await ctx.api.get(home(unit) + '/weather')),
}
// 缩略图：同一时间最多下载 4 张，其余排队；页面离开或重新读取后排队的不再下载。做法照 services/farm.js 的 photoItems。
const thumbJobs = []
let thumbRunning = 0
function pumpThumbs() {
  while (thumbRunning < 4 && thumbJobs.length) {
    const job = thumbJobs.shift()
    if (!job.active()) continue
    thumbRunning++
    files.download(s.f, job.unitId, job.assetId, { active: job.active })
      .then(path => job.done(path), () => job.done(''))
      .finally(() => { thumbRunning--; pumpThumbs() })
  }
}

// 这类单元没有的种类（如地块的 AI 分析；棚舍等其他类型只有档案、现场照片、天气）不发请求，直接显示“暂无数据”。
const skipped = (unit, code) => !s.supports(unit, code)

const base = s.define({ head: null, order: [], sections: {}, ranges: v.RANGES }, async function (ctx) {
  let unit
  try { unit = await ctx.api.get('/units/' + encodeURIComponent(this.unitId || '')) }
  catch (error) { ctx.set({ head: null, order: [], sections: {} }); throw error }
  const order = v.sectionOrder(unit).filter(code => LOADERS[code])
  const sections = {}
  for (const code of order) sections[code] = { state: skipped(unit, code) ? 'none' : 'loading', title: v.titleOf(unit, code) }
  this.unit = unit
  this.seriesTicket = (this.seriesTicket || 0) + 1
  const head = v.profileView(unit)
  ctx.set({ head, order, sections })
  if (ctx.active() && typeof wx.setNavigationBarTitle === 'function') wx.setNavigationBarTitle({ title: head.pageTitle })
  await Promise.all(order.filter(code => sections[code].state === 'loading').map(code => this.loadSection(code)))
})

Page({
  ...base,
  onLoad(options) { this.unitId = (options && options.unit_id) || '' },
  // 看大图、打开文档时微信会先 onHide 再 onShow：带着 viewing 标记的这一对不算离开页面，不作废正在下的缩略图、不整页重读。
  onHide() { if (this.viewing) return; return base.onHide.call(this) },
  onShow() { if (this.viewing) { this.viewing = false; return } return base.onShow.call(this) },
  onUnload() { this.viewing = false; return base.onHide.call(this) },
  // 打开系统预览前设标记；预览没打开（调用失败或抛错）就立即清掉。
  view(open) {
    this.viewing = true
    return new Promise((resolve, reject) => {
      const fail = error => { this.viewing = false; reject(error) }
      try { open(resolve, fail) } catch (error) { fail(error) }
    })
  },

  async loadSection(code) {
    const ctx = this.ctx, unit = this.unit, title = v.titleOf(unit, code)
    if (!ctx || !unit || !LOADERS[code] || skipped(unit, code)) return
    const key = 'sections.' + code
    ctx.set({ [key]: { state: 'loading', title } })
    try {
      const body = await LOADERS[code](ctx, unit); ctx.set({ [key]: { ...body, state: 'ready', title } })
      if (code === 'PHOTOS') this.loadThumbs(ctx, body.items)
    }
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

  // 预警：点一条进详情（天气预警也用本单元跳详情）；底部进这口塘或这块地已结束的预警。
  openAlert(e) { const url = e.currentTarget.dataset.url; if (url) { this.viewing = false; wx.navigateTo({ url }) } },
  openEnded(e) { const url = e.currentTarget.dataset.url; if (url) { this.viewing = false; wx.navigateTo({ url }) } },

  // 养殖记录 / 种植记录：按 next_cursor 接着读，追加到后面（种植记录的翻页参数是 planting_cursor）。
  async loadMoreRecords() {
    const ctx = this.ctx, now = this.data.sections.RECORDS
    if (!ctx || !now || now.state !== 'ready' || now.more || !now.nextCursor) return
    ctx.set({ 'sections.RECORDS.more': true, 'sections.RECORDS.moreError': '' })
    try {
      if (now.planting) {
        const next = v.plantingView(await ctx.api.get(home(this.unit) + '/records?planting_cursor=' + encodeURIComponent(now.nextCursor)))
        const items = now.items.concat(next.items.filter(item => !now.items.some(row => row.id === item.id)))
        ctx.set({ 'sections.RECORDS.items': items, 'sections.RECORDS.nextCursor': next.nextCursor, 'sections.RECORDS.more': false })
        return
      }
      const next = v.recordsView(await ctx.api.get(home(this.unit) + '/records?cursor=' + encodeURIComponent(now.nextCursor)))
      ctx.set({ 'sections.RECORDS.events': now.events.concat(next.events), 'sections.RECORDS.nextCursor': next.nextCursor, 'sections.RECORDS.more': false })
    } catch (error) { ctx.set({ 'sections.RECORDS.more': false, 'sections.RECORDS.moreError': failText(error) }) }
  },

  // 现场照片：缩略图排队下载，下载好一张填一张；失败的那格显示“点此重试”。
  loadThumbs(ctx, items) {
    const unitId = this.unit.unit_id
    for (const item of items) {
      const active = () => ctx.active() && this.ctx === ctx && this.data.sections.PHOTOS && this.data.sections.PHOTOS.items.some(row => row.id === item.id)
      thumbJobs.push({ unitId, assetId: item.assetId, active, done: path => {
        if (!active()) return
        const rows = this.data.sections.PHOTOS.items.map(row => row.id === item.id ? { ...row, url: path, failed: !path } : row)
        ctx.set({ 'sections.PHOTOS.items': rows, 'sections.PHOTOS.groups': v.photoGroups(rows) })
      } })
    }
    pumpThumbs()
  },
  previewPhoto(e) {
    const now = this.data.sections.PHOTOS, item = now && now.items[Number(e.currentTarget.dataset.index)]
    if (!this.ctx || !item) return
    if (item.failed) {
      const rows = now.items.map(row => row.id === item.id ? { ...row, failed: false } : row)
      this.ctx.set({ 'sections.PHOTOS.items': rows, 'sections.PHOTOS.groups': v.photoGroups(rows) })
      return this.loadThumbs(this.ctx, [item])
    }
    if (!item.url) return
    const urls = now.items.map(row => row.url).filter(Boolean)
    return this.view((resolve, reject) => wx.previewImage({ urls, current: item.url, showmenu: false, success: resolve, fail: reject })).catch(() => wx.showToast({ title: '图片无法打开，请重试', icon: 'none' }))
  },
  async loadMorePhotos() {
    const ctx = this.ctx, now = this.data.sections.PHOTOS
    if (!ctx || !now || now.state !== 'ready' || now.more || !now.nextCursor) return
    ctx.set({ 'sections.PHOTOS.more': true, 'sections.PHOTOS.moreError': '' })
    try {
      const next = v.photosView(await ctx.api.get(home(this.unit) + '/photos?cursor=' + encodeURIComponent(now.nextCursor)))
      const rows = now.items.concat(next.items.filter(item => !now.items.some(row => row.id === item.id)))
      ctx.set({ 'sections.PHOTOS.items': rows, 'sections.PHOTOS.groups': v.photoGroups(rows), 'sections.PHOTOS.nextCursor': next.nextCursor, 'sections.PHOTOS.more': false })
      this.loadThumbs(ctx, next.items.filter(item => rows.includes(item)))
    } catch (error) { ctx.set({ 'sections.PHOTOS.more': false, 'sections.PHOTOS.moreError': failText(error) }) }
  },

  // 报告和检测资料：点一行下载后直接打开查看。PDF 用系统文档查看（不带保存菜单），图片用大图预览（不带保存菜单）。
  openDocument(e) {
    const now = this.data.sections.DOCUMENTS, { kind, index } = e.currentTarget.dataset
    const row = now && Array.isArray(now[kind]) && now[kind][Number(index)]
    if (!row) return
    if (row.kind === 'other') return wx.showToast({ title: '这种文件暂不能在手机上打开', icon: 'none' })
    return this.openAsset(row.assetId, filePath => row.kind === 'pdf'
      ? this.view((resolve, reject) => wx.openDocument({ filePath, fileType: 'pdf', showMenu: false, success: resolve, fail: () => reject(new Error('文件无法打开，请重试')) }))
      : this.view((resolve, reject) => wx.previewImage({ urls: [filePath], current: filePath, showmenu: false, success: resolve, fail: () => reject(new Error('图片无法打开，请重试')) })))
  },
  // 地块化验值卡片的“查看化验单”：同一套下载流程；化验单没有文件类型，按文件头判断 PDF 还是图片（同样不带保存菜单）。
  openNutrients(e) {
    const now = this.data.sections.DOCUMENTS, assetId = e && e.detail && e.detail.assetId
    if (!now || !now.nutrients || !assetId || assetId !== now.nutrients.assetId) return
    return this.openAsset(assetId, filePath => this.view((resolve, reject) => labFile.openLabFile(filePath, wx).then(resolve, reject)))
  },
  async openAsset(assetId, open) {
    const ctx = this.ctx, now = this.data.sections.DOCUMENTS
    if (!ctx || !now || !assetId || now.opening) return
    ctx.set({ 'sections.DOCUMENTS.opening': assetId })
    try {
      const filePath = await files.download(s.f, this.unit.unit_id, assetId, { active: ctx.active })
      if (!ctx.active()) return
      await open(filePath)
    } catch (error) {
      if (ctx.active() && error.reason_code !== 'CONTEXT_CHANGED') wx.showToast({ title: failText(error), icon: 'none' })
    } finally { ctx.set({ 'sections.DOCUMENTS.opening': '' }) }
  },
})
