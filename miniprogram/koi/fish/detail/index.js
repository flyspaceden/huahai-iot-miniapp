// 锦鲤“我的鱼”鱼档案页：资料卡、操作（拍照/参赛/换池/改状态/编辑）、成长记录（含离线待上传）、参赛记录、变动记录、删除。
// 参数：fish_id。
// 每次读取记下账号/公司快照和序号，页面切走或又发起新读取时丢弃旧结果；AUTH_REQUIRED 交给 f.error。
// 写操作失败后重试同一件事沿用同一个 command_id（后端据此去重），成功后清掉。
const f = require('../../../services/farm')
const fish = require('../../../services/koi-fish')
const clock = require('../../../services/record-time')
const { displayError } = require('../../../services/labels')

const ORIGIN_LABELS = { SELF_BRED: '自繁', PURCHASED: '购入' }
const MAX_DOWNLOADS = 4
const LENGTH_ERROR = '体长要在 1–150 cm 之间，最多一位小数'
const present = v => v !== undefined && v !== null && v !== ''

// 鱼池所在基地业务时区的今天（YYYY-MM-DD），换池日期用；时区读不到按北京时间（取法同 koi/fish/status）。
function zoneOf(unitId) {
  const unit = (f.session.load('bootstrap', {}).units || []).find(u => u.unit_id === unitId)
  return (unit && unit.business_timezone) || 'Asia/Shanghai'
}
const today = unitId => clock.inspect(new Date().toISOString(), zoneOf(unitId)).date || new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)

// 体长：1–150，最多一位小数；空串返回 ''（表示清空），不合法返回 null。
function parseLength(text) {
  const raw = String(text === undefined || text === null ? '' : text).trim()
  if (!raw) return ''
  if (!/^\d{1,3}(\.\d)?$/.test(raw)) return null
  const n = Number(raw)
  return n >= 1 && n <= 150 ? n : null
}

function fishView(row = {}) {
  const infos = []
  if (ORIGIN_LABELS[row.origin]) infos.push({ label: '来源', value: ORIGIN_LABELS[row.origin] })
  if (present(row.breeder)) infos.push({ label: '生产者', value: row.breeder })
  if (present(row.note)) infos.push({ label: '备注', value: row.note })
  return {
    id: row.fish_id || '', code: row.code || '', unitId: row.unit_id || '', unitName: row.unit_name || '', status: row.status || '',
    title: fish.fishTitle(row), line: fish.fishLine(row),
    statusLabel: row.status_label || '', tone: row.status === 'KEEPING' ? 'ok' : 'muted',
    statusDate: row.status !== 'KEEPING' && row.status_date ? row.status_date : '',
    infos, coverAsset: row.cover ? fish.thumbOf(row.cover) : '',
  }
}

function photoView(row = {}) {
  const caption = fish.photoCaption(row)
  return {
    id: row.photo_id || '', asset: row.asset_id || '', small: fish.thumbOf(row), thumb: '', thumbFailed: false,
    takenAt: row.taken_at || '', date: caption.date, note: caption.note,
    lengthCm: present(row.length_cm) ? Number(row.length_cm) : null, canVoid: row.can_void === true,
  }
}

// “2026 全日本总合锦鲤品评会 · 55 部 · 部门优胜”，没有组别就省掉。
function showView(row = {}) {
  const head = [row.show_year, row.show_name].filter(present).join(' ')
  return { id: row.show_id || '', text: [head, row.class_name, row.placing].filter(present).join(' · '), canVoid: row.can_void === true }
}

function eventView(row = {}, index) {
  const date = row.effective_date || ''
  const text = row.kind === 'MOVE'
    ? date + ' ' + (present(row.from_label) ? '从 ' + row.from_label + ' 换到 ' : '换到 ') + (row.to_label || '')
    : date + ' 状态改为 ' + (row.to_label || '')
  return { id: String(index), text }
}

Page({
  data: {
    fishId: '', loading: false, loaded: false, error: '',
    fish: null, cover: '', canManage: false, canDelete: false, keeping: false,
    photos: [], pending: [], shows: [], events: [], poolChoices: [], pendingError: '', busy: false, opening: false,
  },
  onLoad(options = {}) {
    this.fishId = options.fish_id || ''
    this.moveCommand = null
    this.lengthCommand = null
    this.voidCommands = {}
    this.deleteCommand = null
    this.pendingIds = new Set()
  },
  onShow() {
    if (!f.requireCompany(this)) return
    this.hidden = false
    this.setData({ fishId: this.fishId })
    if (!this.fishId) { this.setData({ error: '缺少鱼档案，请从“我的鱼”进入' }); return }
    this.watchQueue()
    return this.load()
  },
  onHide() { this.hidden = true; this.sequence = (this.sequence || 0) + 1; this.downloads = []; this.unwatchQueue() },
  onUnload() { this.hidden = true; this.unloaded = true; this.sequence = (this.sequence || 0) + 1; this.downloads = []; this.unwatchQueue() },

  // 离线队列：显示时订阅、切走时退订；这条鱼的某张待传照片变成 SYNCED 时重读详情（成长记录里换成正式照片）。
  watchQueue() {
    this.unwatchQueue()
    this.refreshPending()
    try { this.unsubscribe = f.queue.subscribe(() => { if (!this.hidden && this.refreshPending()) this.load() }) } catch (_) { this.unsubscribe = null }
  },
  unwatchQueue() { if (this.unsubscribe) { this.unsubscribe(); this.unsubscribe = null } },
  // 返回 true 表示之前待传的照片里有已经同步完成的。
  // 本机队列读不出来（恢复记录损坏、归属不对等）时只提示一句，不影响详情读取。
  refreshPending() {
    let own
    try { own = f.queue.list().filter(item => item.path === fish.photoPath(this.fishId)) }
    catch (_) { this.pendingIds = new Set(); this.setData({ pending: [], pendingError: '本机待上传照片暂不可读' }); return false }
    const synced = own.some(item => item.state === 'SYNCED' && this.pendingIds.has(item.id))
    const pending = own.filter(item => item.state !== 'SYNCED').map(item => ({
      id: item.id, local: (item.files && item.files[0] && item.files[0].local_path) || '',
      failed: item.state === 'NEEDS_ATTENTION', badge: item.state === 'NEEDS_ATTENTION' ? '上传失败' : '待上传',
    }))
    this.pendingIds = new Set(pending.map(x => x.id))
    this.setData({ pending, pendingError: '' })
    return synced
  },

  async load() {
    if (!this.fishId) return
    const scope = f.session.snapshot(), sequence = this.sequence = (this.sequence || 0) + 1
    const active = () => !this.unloaded && sequence === this.sequence && f.session.matches(scope)
    this.downloads = []
    this.setData({ loading: true, error: '' })
    try {
      const res = (await fish.api.detail(f, this.fishId)) || {}
      if (!active()) return
      const view = fishView(res.fish || {}), keeping = view.status === 'KEEPING', canManage = res.can_manage === true
      // 已下好的同一张小图沿用旧临时文件，返回页面不闪白
      const old = new Map(this.data.photos.filter(p => p.thumb).map(p => [p.id + '|' + p.small, p.thumb]))
      const photos = (Array.isArray(res.photos) ? res.photos : []).map(photoView)
        .sort((a, b) => (Date.parse(a.takenAt) || 0) - (Date.parse(b.takenAt) || 0))
        .map(p => old.has(p.id + '|' + p.small) ? { ...p, thumb: old.get(p.id + '|' + p.small) } : p)
      const cover = view.coverAsset && this.data.fish && this.data.fish.coverAsset === view.coverAsset ? this.data.cover : ''
      this.setData({
        loaded: true, fish: view, cover, canManage, canDelete: res.can_delete === true, keeping, photos,
        shows: (Array.isArray(res.shows) ? res.shows : []).map(showView),
        events: (Array.isArray(res.events) ? res.events : []).map(eventView),
      })
      wx.setNavigationBarTitle({ title: view.code ? view.code + ' · 鱼档案' : '鱼档案' })
      if (view.coverAsset && !cover) this.downloads.push({ kind: 'cover', asset: view.coverAsset, scope, active })
      photos.forEach(p => { if (p.small && !p.thumb) this.downloads.push({ kind: 'photo', id: p.id, asset: p.small, scope, active }) })
      this.pump()
      if (canManage && keeping) await this.loadPools(view, active)
      else this.setData({ poolChoices: [] })
    } catch (error) {
      if (!active()) return
      this.setData({ error: displayError(error) })
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
    } finally {
      if (active()) this.setData({ loading: false })
    }
  },
  // 换池候选：我看得到的在用鱼池，去掉当前池；读不到时候选为空，不影响页面其他部分。
  async loadPools(view, active) {
    try {
      const res = (await fish.api.options(f)) || {}
      if (!active()) return
      const pools = (Array.isArray(res.pools) ? res.pools : []).filter(p => p && p.unit_id && p.unit_id !== view.unitId)
      this.setData({ poolChoices: pools.map(p => ({ unit_id: p.unit_id, name: p.name || '' })) })
    } catch (error) {
      if (!active()) return
      this.setData({ poolChoices: [] })
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
    }
  },
  // 小图：同时最多下 4 张；失败显示占位底色。
  pump() {
    while ((this.downloading || 0) < MAX_DOWNLOADS && this.downloads && this.downloads.length) {
      const job = this.downloads.shift()
      if (!job.active()) continue
      this.downloading = (this.downloading || 0) + 1
      Promise.resolve().then(() => f.files.download(job.asset, { scope: job.scope, active: job.active }))
        .then(file => this.patchThumb(job, file || ''))
        .catch(error => {
          if (error && error.reason_code === 'CONTEXT_CHANGED') return
          this.patchThumb(job, '')
          if (error && error.reason_code === 'AUTH_REQUIRED' && job.active()) f.error(this, error)
        })
        .finally(() => { this.downloading--; this.pump() })
    }
  },
  patchThumb(job, file) {
    if (!job.active()) return
    if (job.kind === 'cover') { this.setData({ cover: file }); return }
    const i = this.data.photos.findIndex(p => p.id === job.id && p.small === job.asset)
    if (i < 0) return
    this.setData({ ['photos[' + i + '].thumb']: file, ['photos[' + i + '].thumbFailed']: !file })
  },
  retry() { return this.load() },

  // 写操作公用：记下快照，页面卸载或账号公司已切时丢弃结果；失败弹提示，AUTH_REQUIRED 交给 f.error。
  async act(run, done) {
    if (this.data.busy) return
    const scope = f.session.snapshot()
    const active = () => !this.unloaded && f.session.matches(scope)
    this.setData({ busy: true })
    try {
      const res = await run()
      if (!active()) return
      await done(res)
    } catch (error) {
      if (!active()) return
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
      else wx.showToast({ title: displayError(error), icon: 'none' })
    } finally {
      // 读取序号变了（换页、重读）也要复位，否则按钮永远点不动；只有页面已卸载时不写。
      if (!this.unloaded) this.setData({ busy: false })
    }
  },
  confirm(options) {
    return new Promise(resolve => wx.showModal({ ...options, success: r => resolve(r || {}), fail: () => resolve({}) }))
  },

  // —— 操作入口 ——
  takePhoto() {
    const v = this.data.fish
    if (!v || !this.data.canManage || !this.data.keeping) return
    f.route('/koi/fish/photo/index?fish_id=' + encodeURIComponent(v.id) + '&code=' + encodeURIComponent(v.code))
  },
  addShow() { if (this.data.fish && this.data.canManage) f.route('/koi/fish/show/index?fish_id=' + encodeURIComponent(this.data.fish.id)) },
  changeStatus() { const v = this.data.fish; if (v && this.data.canManage) f.route('/koi/fish/status/index?fish_id=' + encodeURIComponent(v.id) + '&status=' + encodeURIComponent(v.status)) },
  editProfile() { if (this.data.fish && this.data.canManage) f.route('/koi/fish/edit/index?fish_id=' + encodeURIComponent(this.data.fish.id)) },

  // 换池：large-selector 选完弹确认，日期用今天；同一池同一天重试沿用 command_id。
  async pickPool(e) {
    const v = this.data.fish, pool = this.data.poolChoices[Number(e && e.detail && e.detail.value)]
    if (!v || !pool || !this.data.canManage || !this.data.keeping || this.data.busy) return
    const r = await this.confirm({ title: '换池', content: '把 ' + v.code + ' 从 ' + v.unitName + ' 换到 ' + pool.name + '？', confirmText: '换池', cancelText: '不换' })
    if (!r.confirm) return
    const movedOn = today(v.unitId), key = v.id + '|' + pool.unit_id + '|' + movedOn
    if (!this.moveCommand || this.moveCommand.key !== key) this.moveCommand = { key, id: f.uuid() }
    const body = { command_id: this.moveCommand.id, unit_id: pool.unit_id, moved_on: movedOn }
    return this.act(() => fish.api.move(f, v.id, body), () => {
      this.moveCommand = null
      wx.showToast({ title: '已换池', icon: 'success' })
      return this.load()
    })
  },

  // —— 成长记录 ——
  // 点小图：下载原图后预览。
  async preview(e) {
    const photo = this.data.photos.find(p => p.id === e.currentTarget.dataset.id)
    if (!photo || !photo.asset || this.data.opening) return
    const scope = f.session.snapshot(), sequence = this.sequence
    const active = () => !this.unloaded && !this.hidden && sequence === this.sequence && f.session.matches(scope)
    // 每次点击一个 token：下载期间重读详情或 onHide（previewImage 本身也会触发）使 active() 失效时，仍由这次点击复位 opening。
    const token = this.previewToken = {}
    this.setData({ opening: true })
    try {
      const file = await f.files.download(photo.asset, { purpose: 'VIEW', scope, active })
      if (!active()) return
      await new Promise((resolve, reject) => wx.previewImage({ current: file, urls: [file], success: resolve, fail: () => reject(new Error('原图无法打开，请重试')) }))
    } catch (error) {
      if (!active() || (error && error.reason_code === 'CONTEXT_CHANGED')) return
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
      else wx.showToast({ title: displayError(error), icon: 'none' })
    } finally {
      if (this.previewToken === token && !this.unloaded) { this.previewToken = null; this.setData({ opening: false }) }
    }
  },
  // 长按或点右上角“…”：补填/改体长；can_void 时作废。
  photoMenu(e) {
    const photo = this.data.photos.find(p => p.id === e.currentTarget.dataset.id)
    if (!photo || !this.data.canManage) return
    const items = [{ name: photo.lengthCm === null ? '补填体长' : '改体长', run: () => this.editLength(e) }]
    if (photo.canVoid) items.push({ name: '作废这张', run: () => this.voidPhoto(e) })
    return new Promise(resolve => wx.showActionSheet({
      itemList: items.map(x => x.name),
      success: r => { const item = items[r && r.tapIndex]; resolve(item ? item.run() : undefined) },
      fail: () => resolve(),
    }))
  },
  async editLength(e) {
    const photo = this.data.photos.find(p => p.id === e.currentTarget.dataset.id)
    if (!photo || !this.data.canManage || this.data.busy) return
    const r = await this.confirm({ title: photo.lengthCm === null ? '补填体长（cm）' : '改体长（cm）', editable: true, placeholderText: '1–150，最多一位小数；清空后保存＝删掉体长', content: photo.lengthCm === null ? '' : String(photo.lengthCm), confirmText: '保存' })
    if (!r.confirm) return
    const value = parseLength(r.content)
    if (value === null) { wx.showToast({ title: LENGTH_ERROR, icon: 'none' }); return }
    // 空输入：原来有体长就清空，原来没有就什么都不做。
    if (value === '' && photo.lengthCm === null) return
    const lengthCm = value === '' ? null : value
    if (lengthCm === photo.lengthCm) return
    const key = photo.id + '|' + lengthCm
    if (!this.lengthCommand || this.lengthCommand.key !== key) this.lengthCommand = { key, id: f.uuid() }
    const body = { command_id: this.lengthCommand.id, length_cm: lengthCm }
    return this.act(() => fish.api.setLength(f, photo.id, body), () => {
      this.lengthCommand = null
      wx.showToast({ title: '已保存', icon: 'success' })
      return this.load()
    })
  },
  async voidPhoto(e) {
    const photo = this.data.photos.find(p => p.id === e.currentTarget.dataset.id)
    if (!photo || !photo.canVoid || this.data.busy) return
    const r = await this.confirm({ title: '作废这张照片？', content: (photo.date ? photo.date + ' 拍的这张' : '这张照片') + '作废后不再出现在成长记录里。', confirmText: '作废', cancelText: '不作废' })
    if (!r.confirm) return
    const key = 'photo:' + photo.id, commandId = this.voidCommands[key] || (this.voidCommands[key] = f.uuid())
    return this.act(() => fish.api.voidPhoto(f, photo.id, commandId), () => {
      delete this.voidCommands[key]
      wx.showToast({ title: '已作废', icon: 'success' })
      return this.load()
    })
  },
  // 待上传：上传失败的进同步页处理；其余点开看本机原图。
  openPending(e) {
    const item = this.data.pending.find(x => x.id === e.currentTarget.dataset.id)
    if (!item) return
    if (item.failed) { f.route('/pages/sync/index'); return }
    if (item.local) wx.previewImage({ current: item.local, urls: [item.local], fail: () => {} })
  },

  // —— 参赛记录 ——
  async voidShow(e) {
    const show = this.data.shows.find(s => s.id === e.currentTarget.dataset.id)
    if (!show || !show.canVoid || this.data.busy) return
    const r = await this.confirm({ title: '作废这条参赛记录？', content: show.text, confirmText: '作废', cancelText: '不作废' })
    if (!r.confirm) return
    const key = 'show:' + show.id, commandId = this.voidCommands[key] || (this.voidCommands[key] = f.uuid())
    return this.act(() => fish.api.voidShow(f, show.id, commandId), () => {
      delete this.voidCommands[key]
      wx.showToast({ title: '已作废', icon: 'success' })
      return this.load()
    })
  },

  // —— 删除 ——
  // 先弹说明（不能恢复），再弹输入框让人输入编号；编号对了才发请求（忽略首尾空格和大小写）。
  // 微信的可输入弹窗会把 content 预填进输入框，所以说明和输入分两步弹。
  async deleteFish() {
    const v = this.data.fish
    if (!v || !this.data.canDelete || this.data.busy) return
    const first = await this.confirm({ title: '删除这条鱼的档案？', content: '删除后所有人都看不到这条鱼、它的照片和参赛记录，不能恢复。', confirmText: '继续', confirmColor: '#D3261C', cancelText: '不删除' })
    if (!first.confirm) return
    const typed = await this.confirm({ title: '请输入编号 ' + v.code + ' 确认', editable: true, placeholderText: v.code, content: '', confirmText: '删除', confirmColor: '#D3261C', cancelText: '不删除' })
    if (!typed.confirm) return
    const code = String(typed.content || '').trim()
    if (code.toLowerCase() !== String(v.code).trim().toLowerCase()) { wx.showToast({ title: '编号不对，没有删除', icon: 'none' }); return }
    if (!this.deleteCommand || this.deleteCommand.fishId !== v.id) this.deleteCommand = { fishId: v.id, id: f.uuid() }
    const body = { command_id: this.deleteCommand.id, confirm_code: code }
    return this.act(() => fish.api.deleteFish(f, v.id, body), () => {
      this.deleteCommand = null
      wx.showToast({ title: '已删除', icon: 'success' })
      const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : []
      if (pages.length > 1) wx.navigateBack({ delta: 1 })
      else f.route('/pages/gallery/index')
    })
  },
})
