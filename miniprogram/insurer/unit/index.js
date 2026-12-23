// 保险塘 / 地块详情：先读档案，再按开放的种类一块一块各自读取；某一块读取失败只影响这一块（可单独重试）。
// 养殖 / 种植记录、现场照片、报告和资料各先露几条，“查看全部”用同一个页面带 section 打开：只读那一块，滑到底接着加载。
// 只读页面：没有任何填写、处理、编辑入口。某一块接口 404 只是这一块看不到，不会退回登录页。
const s = require('../shared')
const v = require('./view')
const files = require('../files')
const { createList, listEvents, blank } = require('../../services/list-view')
const labFile = require('../../services/lab-file')

const home = unit => '/units/' + encodeURIComponent(unit.unit_id)
const failText = error => (s.f.displayError ? s.f.displayError(error) : '') || '读取失败，请重试'

const recordsOf = (unit, res) => unit.unit_type === 'FIELD' ? v.plantingView(res) : v.recordsView(res)
// 每一块怎么读：返回这一块 ready 时的内容。之后加的块（现场照片、报告和检测资料）在这里补一项、在 wxml 补一个同名模板。
const LOADERS = {
  PROFILE: async (ctx, unit) => v.profileView(unit),
  READINGS: async (ctx, unit) => ({ ...v.readingsView(await ctx.api.get(home(unit) + '/readings'), unit.unit_type), chosen: '', range: '24h', series: null }),
  DEVICES: async (ctx, unit) => v.devicesView(await ctx.api.get(home(unit) + '/devices')),
  ALERTS: async (ctx, unit) => v.alertsView(await ctx.api.get(home(unit) + '/alerts?state=open'), unit.unit_id, unit.name),
  AI: async (ctx, unit) => v.aiView(await ctx.api.get(home(unit) + '/ai')),
  // 塘口是养殖记录，地块是种植记录（同一个接口，地块看 planting）
  RECORDS: async (ctx, unit) => v.brief(recordsOf(unit, await ctx.api.get(home(unit) + '/records')), 5),
  PHOTOS: async (ctx, unit, page) => { const body = v.brief(v.photosView(await ctx.api.get(home(unit) + '/photos')), 9); return { ...body, items: body.items.map(item => page.photoCell(item)) } },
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
// “查看全部”的三种列表
const LISTS = {
  // 塘口和地块是两套游标：养殖记录 cursor、种植记录 planting_cursor
  RECORDS: page => ({ name: '记录', cursorOnly: true, load: async ({ cursor }) => {
    const unit = page.unit, param = unit.unit_type === 'FIELD' ? 'planting_cursor' : 'cursor'
    const { items, nextCursor } = recordsOf(unit, await page.ctx.api.get(home(unit) + '/records' + (cursor ? '?' + param + '=' + encodeURIComponent(cursor) : '')))
    return { items, next_cursor: nextCursor }
  } }),
  PHOTOS: page => ({ name: '照片', unit: '张', batch: 30, cursorOnly: true, view: item => page.photoCell(item), load: async ({ cursor }) => {
    const { items, nextCursor } = v.photosView(await page.ctx.api.get(home(page.unit) + '/photos' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : '')))
    return { items, next_cursor: nextCursor }
  } }),
  DOCUMENTS: (page, options) => ({
    name: '资料', unit: '份', search: '搜标题', text: row => row.title, reload: () => page.reload(),
    filters: [{ key: 'group', label: '分类', kind: 'tabs', initial: options.group || '', of: row => row.group }, { key: 'time', label: '更新时间', kind: 'time', of: row => row.at }],
    sorts: [{ key: '-at', label: '最近更新的在前', by: row => row.at }, { key: 'title', label: '按标题', by: row => row.title }],
  }),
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

const base = s.define({ head: null, order: [], sections: {}, ranges: v.RANGES, focus: '', list: blank(), capped: false }, async function (ctx) {
  let unit
  try { unit = await ctx.api.get('/units/' + encodeURIComponent(this.unitId || '')) }
  catch (error) { ctx.set({ head: null, order: [], sections: this.focus ? { DOCUMENTS: { opening: '' } } : {} }); throw error }
  this.unit = unit
  // 没下完、没下成的缩略图重新下；换了账号的旧内容一眼都不留
  const same = this.shownScope === s.scopeKey()
  this.shownScope = s.scopeKey(); this.wanted.clear()
  this.thumbs.forEach((thumb, id) => { if (!same || !thumb.url) this.thumbs.delete(id) })
  const head = v.profileView(unit)
  if (ctx.active() && typeof wx.setNavigationBarTitle === 'function') wx.setNavigationBarTitle({ title: this.focus ? v.titleOf(unit, this.focus) : head.pageTitle })
  if (this.focus) { ctx.set({ head }); return this.loadAll(ctx) }
  const order = v.sectionOrder(unit).filter(code => LOADERS[code]), old = same ? this.data.sections : {}, sections = {}
  // 从预警详情等返回时重读：已经读出来的先留在原处，不缩成“读取中”把人拉回开头
  for (const code of order) sections[code] = skipped(unit, code) ? { state: 'none', title: v.titleOf(unit, code) } : old[code] && old[code].state === 'ready' ? old[code] : { state: 'loading', title: v.titleOf(unit, code) }
  this.seriesTicket = (this.seriesTicket || 0) + 1
  ctx.set({ head, order, sections })
  await Promise.all(order.filter(code => sections[code].state !== 'none').map(code => this.loadSection(code)))
})

Page({
  ...base,
  ...listEvents,
  onLoad(options = {}) {
    this.unitId = options.unit_id || ''
    // 缩略图：编号 → { url, failed }；wanted 是已经排进下载队列的
    this.thumbs = new Map(); this.wanted = new Set()
    this.focus = LISTS[options.section] ? options.section : ''
    if (!this.focus) return
    this.setData({ focus: this.focus, 'sections.DOCUMENTS': { opening: '' } })
    this.list = createList(this, 'list', { scope: s.scopeKey, errorText: failText, ...LISTS[this.focus](this, options) })
  },
  onReachBottom() { return this.list && this.list.more() },
  // 只看这一块：记录和照片按游标一批批取；资料一次给全，在本机筛
  async loadAll(ctx) {
    if (this.focus !== 'DOCUMENTS') return this.list.refresh()
    this.list.wait()
    try {
      const all = v.documentRows(await ctx.api.get(home(this.unit) + '/documents'))
      if (!ctx.active()) return
      this.list.options('group', all.groups)
      this.list.set(all.rows)
      ctx.set({ capped: all.capped })
    } catch (error) { if (ctx.active()) this.list.fail(failText(error)) }
  },
  // “查看全部”：回来时这一页不算离开过，停在原处、不重读
  openAll(e) {
    const { code, group } = e.currentTarget.dataset
    if (!this.unit || !LISTS[code]) return
    this.viewing = true
    wx.navigateTo({ url: '/insurer/unit/index?unit_id=' + encodeURIComponent(this.unit.unit_id) + '&section=' + code + (group ? '&group=' + group : ''), fail: () => { this.viewing = false } })
  },
  // 看大图、打开文档时微信会先 onHide 再 onShow：带着 viewing 标记的这一对不算离开页面，不作废正在下的缩略图、不整页重读。
  onHide() { if (this.viewing) return; if (this.list) this.list.stop(); return base.onHide.call(this) },
  onShow() { if (this.viewing) { this.viewing = false; return } return base.onShow.call(this) },
  onUnload() { this.viewing = false; if (this.list) this.list.stop(); return base.onHide.call(this) },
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
    if (!this.data.sections[code] || this.data.sections[code].state !== 'ready') ctx.set({ [key]: { state: 'loading', title } })
    try { const body = await LOADERS[code](ctx, unit, this); ctx.set({ [key]: { ...body, state: 'ready', title } }) }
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

  // 现场照片：画到哪张才下载哪张的缩略图，下载好只更新自己那一格；失败的那格显示“点此重试”。
  photoCell(item) {
    const thumb = this.thumbs.get(item.id)
    if (!thumb) this.loadThumb(item)
    return { ...item, ...thumb }
  },
  loadThumb(item) {
    if (this.wanted.has(item.id)) return
    this.wanted.add(item.id)
    const ctx = this.ctx
    thumbJobs.push({ unitId: this.unitId, assetId: item.assetId, active: () => ctx.active() && this.ctx === ctx, done: path => {
      if (!ctx.active() || this.ctx !== ctx) return
      this.wanted.delete(item.id)
      this.paintThumb(item.id, { url: path, failed: !path })
    } })
    pumpThumbs()
  },
  photoCells() { return this.focus ? this.data.list.items : (this.data.sections.PHOTOS || {}).items || [] },
  paintThumb(id, thumb) {
    this.thumbs.set(id, thumb)
    const at = this.photoCells().findIndex(item => item.id === id)
    if (at < 0) return
    const cell = (this.focus ? 'list' : 'sections.PHOTOS') + '.items[' + at + '].'
    this.ctx.set({ [cell + 'url']: thumb.url, [cell + 'failed']: thumb.failed })
  },
  previewPhoto(e) {
    const cells = this.photoCells(), item = cells.find(cell => cell.id === e.currentTarget.dataset.id)
    if (!this.ctx || !item) return
    if (item.failed) { this.paintThumb(item.id, { url: '', failed: false }); this.loadThumb(item); return }
    if (!item.url) return
    const urls = cells.map(cell => cell.url).filter(Boolean)
    return this.view((resolve, reject) => wx.previewImage({ urls, current: item.url, showmenu: false, success: resolve, fail: reject })).catch(() => wx.showToast({ title: '图片无法打开，请重试', icon: 'none' }))
  },

  // 报告和检测资料：点一行下载后直接打开查看。PDF 用系统文档查看（不带保存菜单），图片用大图预览（不带保存菜单）。
  openDocument(e) {
    const now = this.data.sections.DOCUMENTS, { kind, index, id } = e.currentTarget.dataset
    const row = this.focus ? this.list.rows.find(item => item.id === id) : now && Array.isArray(now[kind]) && now[kind][Number(index)]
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
