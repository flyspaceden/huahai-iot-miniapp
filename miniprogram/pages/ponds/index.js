// 我的塘：每口塘一张卡片，喂料 / 死鱼 / 拍照 一步到位；记录走原离线队列，没网也能先存。
const f = require('../../services/farm')
const { collectGrant } = require('../../services/alerts')
const devices = require('../../services/devices')
const { createList, listEvents, blank, compare } = require('../../services/list-view')

const KIND_TITLES = { FEED: '喂料', MORTALITY: '记死鱼', STOCK: '放苗', OPENING: '期初建账' }
const pad = n => String(n).padStart(2, '0')
function shanghaiNow(date = new Date()) {
  const d = new Date(date.getTime() + 8 * 3600000)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:00+08:00`
}
const QTY = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,3})?$/
const clean = v => String(v || '').trim().replace(/[，,]/g, '')
const positive = v => QTY.test(v) && Number(v) > 0
function stockText(stock) {
  if (!stock || stock.basis === 'UNKNOWN') return '数量未知'
  const parts = []
  if (stock.count) parts.push(Number(stock.count).toLocaleString() + ' 尾')
  if (stock.weight_kg) parts.push(Number(stock.weight_kg).toLocaleString() + ' 公斤')
  return (stock.basis === 'ESTIMATED' ? '约 ' : '') + parts.join(' / ')
}
function cardView(item) {
  const c = item.cycle
  return {
    unit_id: item.unit_id, station_id: item.station_id, name: item.name, responsible: item.responsible, stocked: !!c,
    unfed: !!c && !Number(item.today.feed_kg),
    line: c ? `${c.species || '品种未填'} · 第 ${c.days} 天${c.opening_balance ? ' · 期初建账' : ''}` : '空塘，未在养',
    stock: c ? stockText(c.stock) : '',
    today: `今天：喂料 ${item.today.feed_kg ? Number(item.today.feed_kg) + ' 公斤' : '—'} · 死鱼 ${item.today.mortality_count ? Number(item.today.mortality_count) + ' 尾' : '—'}`,
    cycle_id: c ? c.cycle_id : '',
  }
}

const owner = () => { const now = f.session.snapshot(); return now.userId + ':' + now.organizationId }

Page({
  ...listEvents,
  data: { cards: blank(), error: '', pending: 0, sheet: null, form: {}, species: [], speciesIndex: 0, saving: false, sheetError: '', permissions: {}, devices: {}, devicesReady: false },
  onShow() {
    f.tab(this, 1)
    if (!f.requireCompany(this)) return
    const bootstrap = f.session.load('bootstrap', {})
    this.setData({ species: (bootstrap.species || []).filter(s => s.status !== 'INACTIVE'), permissions: f.permissions() })
    this.unsubscribe = this.unsubscribe || f.queue.subscribe(() => this.countPending())
    this.countPending()
    this.loadDevices()
    return this.reload()
  },
  onUnload() { if (this.unsubscribe) this.unsubscribe() },
  onReachBottom() { if (this.cards) this.cards.more() },
  onPullDownRefresh() { this.reload().finally(() => wx.stopPullDownRefresh()) },
  countPending() {
    try { this.setData({ pending: f.queue.list().filter(item => item.state !== 'SYNCED').length }) } catch (_) { this.setData({ pending: 0 }) }
  },
  // 有的塘归我、有的不归我时才分“我负责的”，一打开先看自己的；这一点变了或换了公司就重建，条件从头来。
  openList(mixed) {
    const key = owner()
    if (this.cards && this.listOwner === key && (mixed === undefined || this.mixed === mixed)) return
    this.listOwner = key
    this.mixed = !!mixed
    const canDevices = devices.canView(f.permissions())
    this.cards = createList(this, 'cards', {
      name: '塘', unit: '口', id: 'unit_id', search: '塘名', scope: owner, text: row => row.name,
      filters: [
        { key: 'show', label: '看哪些', kind: 'tabs', always: this.mixed, initial: this.mixed ? 'mine' : '',
          options: [...(this.mixed ? [{ value: 'mine', label: '我负责的' }] : []), { value: 'unfed', label: '今天没喂' }, { value: 'empty', label: '空塘' }],
          of: row => [row.responsible ? 'mine' : '', row.unfed ? 'unfed' : '', row.stocked ? '' : 'empty'] },
        { key: 'station_id', label: '基地', of: row => row.station_id },
      ],
      sorts: [{ key: 'mine', label: '我负责的在前' }, ...(canDevices ? [{ key: '-abnormal', label: '设备异常在前', by: row => (this.data.devices[row.unit_id] || {}).abnormal || 0 }] : [])],
      view: ({ station_id, unfed, cycle_id, ...shown }) => shown,
      empty: '还没有可以查看的塘。请让场长或公司超级管理员给你分配塘。',
      reload: () => this.reload(),
    })
  },
  async reload() {
    // 只认最后一次读取：下拉刷新、保存后刷新、切回本页同时在路上时，先发的慢请求不能盖掉后发的结果。
    const sequence = this.sequence = (this.sequence || 0) + 1, key = owner()
    const active = () => sequence === this.sequence && key === owner()
    if (this.listOwner !== key) this.all = []
    this.openList()
    this.cards.wait()
    this.setData({ error: '' })
    try {
      const result = await f.api.get('/pond-board')
      if (!active()) return
      // 喂料、死鱼、拍照按塘找卡片，这里必须是全部塘，和正在看哪一类无关。
      this.all = (result.items || []).map(cardView).sort((a, b) => !!b.responsible - !!a.responsible || compare(a.name, b.name))
      const mine = this.all.filter(row => row.responsible).length
      this.openList(mine > 0 && mine < this.all.length)
      this.cards.set(this.all)
      const stations = (f.session.load('bootstrap', {}).stations || []).filter(row => this.all.some(card => card.station_id === row.station_id))
      this.cards.options('station_id', stations.length > 1 ? stations.map(row => ({ value: row.station_id, label: row.name })) : [])
    } catch (error) {
      if (!active()) return
      const text = f.displayError(error)
      this.cards.fail(text)
      if ((this.all || []).length) this.setData({ error: text })
    }
  },
  // 设备摘要（每口塘几台异常、几台已报修）：能看塘读数或设备的人才读；读不到就不显示，不影响记录。
  async loadDevices() {
    const sequence = this.deviceSequence = (this.deviceSequence || 0) + 1
    if (!devices.canView(f.permissions())) { this.setData({ devices: {}, devicesReady: false }); return }
    try {
      const [board, orders] = await Promise.all([devices.api.board(f), devices.api.orders(f, { status: 'ACTIVE' })])
      if (sequence !== this.deviceSequence) return
      // 入口按 can_report 显示：没有一台能报修的设备就不显示“全部设备与报修”。
      const summaries = devices.pondSummaries(board, f.items ? f.items(orders) : (orders && orders.items) || [])
      this.setData({ devices: summaries, devicesReady: Object.keys(summaries).length > 0 })
      if (this.all && this.all.length && this.data.cards.bar.sort === '-abnormal') this.cards.set(this.all)
    } catch (_) {
      if (sequence === this.deviceSequence) this.setData({ devices: {}, devicesReady: false })
    }
  },
  openDevices(e) {
    const unit = e.currentTarget.dataset.unit
    wx.navigateTo({ url: '/pages/devices/index' + (unit ? '?unit_id=' + encodeURIComponent(unit) : '') })
  },
  openSheet(e) {
    const { kind, unit } = e.currentTarget.dataset
    // 记录喂料 / 死鱼时顺带攒一次微信提醒次数；出错或被拒都不影响打开记录单。
    if (kind === 'FEED' || kind === 'MORTALITY') collectGrant(f)
    const card = (this.all || []).find(c => c.unit_id === unit)
    if (!card) return
    const last = kind === 'FEED' ? f.session.load('pond-last-feed:' + unit, null) : null
    this.setData({ sheet: { kind, title: KIND_TITLES[kind], unit_id: unit, name: card.name, cycle_id: card.cycle_id }, form: { feed: last ? last.name : '', kg: last ? last.kg : '', count: '', weight: '', size: '', day: '' }, sheetError: '', saving: false })
  },
  closeSheet() { if (!this.data.saving) this.setData({ sheet: null }) },
  noop() {},
  input(e) { this.setData({ ['form.' + e.currentTarget.dataset.field]: e.detail.value }) },
  speciesChange(e) { this.setData({ speciesIndex: Number(e.detail.value) }) },
  dayChange(e) { this.setData({ 'form.day': e.detail.value }) },
  payload() {
    const { sheet, form, species, speciesIndex } = this.data
    const count = clean(form.count), weight = clean(form.weight), size = clean(form.size)
    const quantities = () => {
      if (count && !positive(count)) throw new Error('尾数请填大于 0 的数字')
      if (weight && !positive(weight)) throw new Error('重量请填大于 0 的数字（公斤）')
      if (!count && !weight) throw new Error('尾数和重量至少填一个')
      if (size && !positive(size)) throw new Error('规格请填每斤多少尾，例如 4')
      return { ...(count ? { count } : {}), ...(weight ? { weight_kg: weight } : {}), ...(size ? { fish_per_jin: size } : {}) }
    }
    if (sheet.kind === 'FEED') {
      const kg = clean(form.kg), name = String(form.feed || '').trim()
      if (!name) throw new Error('请填写饲料名称')
      if (!positive(kg)) throw new Error('请填写喂了多少公斤')
      return { event_type: 'FEED', unit_id: sheet.unit_id, cycle_id: sheet.cycle_id, occurred_at: shanghaiNow(), feed_items: [{ feed_name: name.slice(0, 100), quantity_kg: kg }] }
    }
    if (sheet.kind === 'MORTALITY') return { event_type: 'MORTALITY', unit_id: sheet.unit_id, cycle_id: sheet.cycle_id, occurred_at: shanghaiNow(), ...quantities() }
    const speciesRow = species[speciesIndex]
    if (!speciesRow) throw new Error('公司还没有设置品种，请联系场长或公司超级管理员')
    if (sheet.kind === 'STOCK') return { event_type: 'STOCK', unit_id: sheet.unit_id, species_id: speciesRow.species_id, occurred_at: shanghaiNow(), ...quantities() }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.day || '')) throw new Error('请选择大概哪天放的苗')
    return { event_type: 'STOCK', unit_id: sheet.unit_id, species_id: speciesRow.species_id, occurred_at: form.day + 'T08:00:00+08:00', opening_balance: true, measurement_basis: 'ESTIMATED', ...quantities() }
  },
  async save() {
    if (this.data.saving) return
    let payload
    try { payload = this.payload() } catch (error) { this.setData({ sheetError: error.message }); return }
    const sheet = this.data.sheet
    this.setData({ saving: true, sheetError: '' })
    try {
      f.queue.add({ path: '/production/events', payload })
      if (sheet.kind === 'FEED') f.session.save('pond-last-feed:' + sheet.unit_id, { name: payload.feed_items[0].feed_name, kg: payload.feed_items[0].quantity_kg })
      this.setData({ sheet: null, saving: false })
      wx.showToast({ title: '已保存', icon: 'success' })
      await f.queue.synchronize().catch(() => {})
      this.countPending()
      return this.reload()
    } catch (error) {
      this.setData({ saving: false, sheetError: f.displayError(error) })
    }
  },
  async photo(e) {
    const unit = e.currentTarget.dataset.unit
    // 拍照不顺带攒提醒次数：授权框与相机同时弹出可能打断拍照。
    try {
      await f.capturePhotos({ source: 'camera', category: 'NORMAL', unitId: unit })
      wx.showToast({ title: '照片已保存', icon: 'success' })
      await f.queue.synchronize().catch(() => {})
      this.countPending()
    } catch (error) {
      if (error && /cancel/i.test(error.errMsg || error.message || '')) return
      wx.showToast({ title: f.displayError(error), icon: 'none' })
    }
  },
  openSync() { wx.navigateTo({ url: '/pages/sync/index' }) },
  openAllUnits() { wx.navigateTo({ url: '/pages/daily/context/index' }) },
})
