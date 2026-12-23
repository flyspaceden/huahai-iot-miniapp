// 锦鲤“我的鱼”鱼档案页：资料卡、操作（拍照/拍视频/参赛/换池/改状态/编辑）、成长记录（照片和视频，含离线待上传）、参赛记录、变动记录、删除。
// 参数：fish_id；all=1 只看全部照片（档案页先露最近 12 张，“查看全部”用同一个页面带 all 打开，滑到底接着画，可按年份看）。
// 每次读取记下账号/公司快照和序号，页面切走或又发起新读取时丢弃旧结果；AUTH_REQUIRED 交给 f.error。
// 写操作失败后重试同一件事沿用同一个 command_id（后端据此去重），成功后清掉。
const f = require('../../../services/farm')
const fish = require('../../../services/koi-fish')
const clock = require('../../../services/record-time')
const { displayError } = require('../../../services/labels')
const aiDenial = require('../../../services/ai-denial')
const quota = require('../../../services/quota-bar')
const { createList, listEvents, blank } = require('../../../services/list-view')

const ORIGIN_LABELS = { SELF_BRED: '自繁', PURCHASED: '购入' }
const MAX_DOWNLOADS = 4
// 档案页先露几张、“查看全部”一批画几张（一行 4 张）
const FIRST = 12, BATCH = 24
const LENGTH_ERROR = '体长要在 1–150 cm 之间，最多一位小数'
const VIDEO_FULL = '这条鱼已经有 10 段视频了，请先作废旧的再拍'
const PLAY_PAGE = '/koi/fish/play/index'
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

// 成长记录一项：照片或视频。视频的 asset 是 mp4，格子里显示封面小图（没有小图用封面原图），不带体长。
// score：这张照片最新一条评分记录（原样保留，菜单据此决定“品相评分”做什么）；scoreBadge：右下角角标文字，视频恒为空。
function photoView(row = {}) {
  const caption = fish.photoCaption(row), isVideo = row.media_kind === 'VIDEO'
  const durationS = isVideo && Number.isFinite(Number(row.duration_s)) && row.duration_s !== null ? Number(row.duration_s) : null
  return {
    id: row.photo_id || '', asset: row.asset_id || '',
    small: isVideo ? (row.thumb_asset_id || row.cover_asset_id || '') : fish.thumbOf(row),
    takenAt: row.taken_at || '', date: caption.date, year: caption.date.slice(0, 4), note: isVideo ? '' : caption.note,
    lengthCm: !isVideo && present(row.length_cm) ? Number(row.length_cm) : null, canVoid: row.can_void === true,
    isVideo, thumbAsset: isVideo ? (row.thumb_asset_id || row.cover_asset_id || '') : '',
    durationS, duration: durationS === null ? '' : fish.durationText(durationS),
    score: isVideo ? null : (row.score || null), scoreBadge: isVideo ? '' : fish.scoreBadge(row.score),
  }
}

// 分数变化：最新一项优先取当前版本的最后一项；列表新的在上，旧版本各行排在当前版本之后并标“旧版本”。
function scoreTrendView(rows) {
  const list = (Array.isArray(rows) ? rows : []).filter(r => r && present(r.score))
  const current = list.filter(r => r.current_model !== false), old = list.filter(r => r.current_model === false)
  const top = current.length ? current[current.length - 1] : list[list.length - 1]
  const line = (r, i) => ({
    id: String(i), old: r.current_model === false,
    text: (r.date || '') + ' · ' + r.score + ' 分 · ' + (r.band_label || '') + (Number(r.photo_count) > 1 ? '（' + Number(r.photo_count) + ' 张平均）' : ''),
  })
  return {
    latest: top ? top.score + ' 分 · ' + (top.band_label || '') : '',
    trend: current.slice().reverse().concat(old.slice().reverse()).map(line),
  }
}

// 播放页地址：线上视频带 asset_id / thumb / duration；本机待传视频带 local / duration。
function playUrl(params) {
  return PLAY_PAGE + '?' + Object.entries(params).filter(([, v]) => present(v)).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&')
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
  ...listEvents,
  data: {
    fishId: '', all: false, loading: false, loaded: false, error: '',
    fish: null, cover: '', canManage: false, canDelete: false, keeping: false, videoCount: 0,
    photos: blank(), pending: [], shows: [], events: [], poolChoices: [], pendingError: '', busy: false, opening: false,
    scoringAvailable: false, scoreLatest: '', scoreTrend: [],
  },
  onLoad(options = {}) {
    this.fishId = options.fish_id || ''
    this.setData({ all: options.all === '1' })
    // 已下好的小图（照片编号|小图编号 → 本机文件）：重画、返回时沿用，不闪白也不重下
    this.thumbs = new Map(); this.queued = new Set()
    this.photos = createList(this, 'photos', {
      name: '照片', unit: '张', batch: this.data.all ? BATCH : FIRST, scope: () => f.session.snapshot().generation,
      filters: [{ key: 'year', label: '年份', kind: 'tabs', of: photo => photo.year }], view: photo => this.photoCell(photo), reload: () => this.load(),
    })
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
    // 待传视频：files 顺序 [视频, 封面]，格子显示封面，点了播本机视频。
    const localOf = (item, i) => (item.files && item.files[i] && item.files[i].local_path) || ''
    const pending = own.filter(item => item.state !== 'SYNCED').map(item => {
      const isVideo = fish.isVideoItem(item), seconds = isVideo ? Number(item.payload.duration_s) : NaN
      return {
        id: item.id, isVideo, local: localOf(item, isVideo ? 1 : 0), video: isVideo ? localOf(item, 0) : '',
        durationS: Number.isFinite(seconds) ? seconds : null, duration: Number.isFinite(seconds) ? fish.durationText(seconds) : '',
        failed: item.state === 'NEEDS_ATTENTION', badge: item.state === 'NEEDS_ATTENTION' ? '上传失败' : '待上传',
      }
    })
    this.pendingIds = new Set(pending.map(x => x.id))
    this.setData({ pending, pendingError: '' })
    // 已同步的视频释放手机空间（删本机视频和封面）；放在最后，队列写入引起的再次刷新不会重复判成“新同步”。
    fish.releaseSyncedVideos(f.queue, wx)
    return synced
  },

  async load() {
    if (!this.fishId) return
    const scope = f.session.snapshot(), sequence = this.sequence = (this.sequence || 0) + 1
    const active = () => !this.unloaded && sequence === this.sequence && f.session.matches(scope)
    this.downloads = []; this.queued.clear(); this.job = { scope, active }
    this.photos.wait()
    this.setData({ loading: true, error: '' })
    try {
      const res = (await fish.api.detail(f, this.fishId)) || {}
      if (!active()) return
      const view = fishView(res.fish || {}), keeping = view.status === 'KEEPING', canManage = res.can_manage === true
      // 新的在前
      const photos = (Array.isArray(res.photos) ? res.photos : []).map(photoView)
        .sort((a, b) => (Date.parse(b.takenAt) || 0) - (Date.parse(a.takenAt) || 0))
      const trend = scoreTrendView(res.score_trend)
      const cover = view.coverAsset && this.data.fish && this.data.fish.coverAsset === view.coverAsset ? this.data.cover : ''
      this.setData({
        loaded: true, fish: view, cover, canManage, canDelete: res.can_delete === true, keeping,
        videoCount: Number(res.video_count) || 0,
        // 旧后端没有 scoring 字段时按不可用处理，入口不出现。
        scoringAvailable: !!(res.scoring && res.scoring.available), scoreLatest: trend.latest, scoreTrend: trend.trend,
        shows: (Array.isArray(res.shows) ? res.shows : []).map(showView),
        events: (Array.isArray(res.events) ? res.events : []).map(eventView),
      })
      wx.setNavigationBarTitle({ title: view.code ? view.code + ' · 鱼档案' : '鱼档案' })
      if (view.coverAsset && !cover) this.downloads.push({ kind: 'cover', asset: view.coverAsset, scope, active })
      const years = Array.from(new Set(photos.map(photo => photo.year).filter(Boolean)))
      this.photos.options('year', years.length > 1 ? years.map(value => ({ value, label: value + ' 年' })) : [])
      this.photos.set(photos)
      this.pump()
      if (canManage && keeping) await this.loadPools(view, active)
      else this.setData({ poolChoices: [] })
    } catch (error) {
      if (!active()) return
      this.setData({ error: displayError(error) })
      this.photos.fail(displayError(error))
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
  photo(id) { return this.photos.rows.find(photo => photo.id === id) },
  // 画到哪张才下哪张的小图
  photoCell(photo) {
    const thumb = this.thumbs.get(photo.id + '|' + photo.small) || ''
    if (photo.small && !thumb && !this.queued.has(photo.id)) { this.queued.add(photo.id); this.downloads.push({ kind: 'photo', id: photo.id, asset: photo.small, ...this.job }) }
    const { id, date, note, canVoid, isVideo, duration, scoreBadge } = photo
    return { id, date, note, canVoid, isVideo, duration, scoreBadge, thumb }
  },
  onReachBottom() { if (this.data.all) { this.photos.more(); this.pump() } },
  changeList(e) { listEvents.changeList.call(this, e); this.pump() },
  tapListFoot(e) { listEvents.tapListFoot.call(this, e); this.pump() },
  openAll() { f.route('/koi/fish/detail/index?fish_id=' + encodeURIComponent(this.fishId) + '&all=1') },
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
    if (file) this.thumbs.set(job.id + '|' + job.asset, file)
    const i = this.data.photos.items.findIndex(p => p.id === job.id)
    if (i >= 0 && file) this.setData({ ['photos.items[' + i + '].thumb']: file })
  },
  retry() { return this.load() },

  // 写操作公用：记下快照，页面卸载或账号公司已切时丢弃结果；失败弹提示，AUTH_REQUIRED 交给 f.error。
  // fail(error) 返回 true 表示已自行处理该错误，不再弹通用提示。
  async act(run, done, fail) {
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
      else if (!(fail && fail(error))) wx.showToast({ title: displayError(error), icon: 'none' })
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
  // 拍视频：满 10 段有效视频时只提示，不进页面（后端同样会拦）。
  takeVideo() {
    const v = this.data.fish
    if (!v || !this.data.canManage || !this.data.keeping) return
    // 这条鱼本机还在排队上传的视频（不含上传失败的）也算进 10 段里。
    const queued = (this.data.pending || []).filter(x => x.isVideo && !x.failed).length
    if (this.data.videoCount + queued >= fish.VIDEO_LIMIT) { wx.showToast({ title: VIDEO_FULL, icon: 'none' }); return }
    f.route('/koi/fish/video/index?fish_id=' + encodeURIComponent(v.id) + '&code=' + encodeURIComponent(v.code))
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
  // 点小图：照片下载原图后预览；视频进播放页（由播放页下载）。
  async preview(e) {
    const photo = this.photo(e.currentTarget.dataset.id)
    if (!photo || !photo.asset || this.data.opening) return
    if (photo.isVideo) { this.openPlay(playUrl({ asset_id: photo.asset, thumb: photo.thumbAsset, duration: photo.durationS })); return }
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
  // 进播放页：跳转完成前不响应再次点击（防连点开两个播放页），写法同照片预览的 opening + token。
  openPlay(url) {
    if (this.data.opening) return
    const token = this.previewToken = {}
    const done = () => { if (this.previewToken === token && !this.unloaded) { this.previewToken = null; this.setData({ opening: false }) } }
    this.setData({ opening: true })
    try { wx.navigateTo({ url, complete: done }) } catch (_) { done() }
  },
  // 长按或点右上角“…”：照片补填/改体长；can_void 时作废。视频没有体长，只有“作废这段”。
  photoMenu(e) {
    const photo = this.photo(e.currentTarget.dataset.id)
    if (!photo || !this.data.canManage) return
    const items = photo.isVideo ? [] : [{ name: photo.lengthCm === null ? '补填体长' : '改体长', run: () => this.editLength(e) }]
    // 品相评分：没评过且服务可用→发起；体长已改且服务可用→按新体长重评；其余已有评分的→打开结果页。
    if (!photo.isVideo) {
      const score = photo.score, available = this.data.scoringAvailable
      if (!score) { if (available) items.push({ name: '品相评分', run: () => this.startScore(e) }) }
      else if (score.length_stale && available) items.push({ name: '按新体长重新评分', run: () => this.startScore(e) })
      else items.push({ name: '品相评分', run: () => this.openScore(e) })
    }
    if (photo.canVoid) items.push({ name: photo.isVideo ? '作废这段' : '作废这张', run: () => this.voidPhoto(e) })
    if (!items.length) return
    return new Promise(resolve => wx.showActionSheet({
      itemList: items.map(x => x.name),
      success: r => { const item = items[r && r.tapIndex]; resolve(item ? item.run() : undefined) },
      fail: () => resolve(),
    }))
  },
  // 返回 true 表示体长已保存（发起评分前补体长用）。
  async editLength(e) {
    const photo = this.photo(e.currentTarget.dataset.id)
    if (!photo || photo.isVideo || !this.data.canManage || this.data.busy) return false
    const r = await this.confirm({ title: photo.lengthCm === null ? '补填体长（cm）' : '改体长（cm）', editable: true, placeholderText: '1–150，最多一位小数；清空后保存＝删掉体长', content: photo.lengthCm === null ? '' : String(photo.lengthCm), confirmText: '保存' })
    if (!r.confirm) return false
    const value = parseLength(r.content)
    if (value === null) { wx.showToast({ title: LENGTH_ERROR, icon: 'none' }); return false }
    // 空输入：原来有体长就清空，原来没有就什么都不做。
    if (value === '' && photo.lengthCm === null) return false
    const lengthCm = value === '' ? null : value
    if (lengthCm === photo.lengthCm) return false
    const key = photo.id + '|' + lengthCm
    if (!this.lengthCommand || this.lengthCommand.key !== key) this.lengthCommand = { key, id: f.uuid() }
    const body = { command_id: this.lengthCommand.id, length_cm: lengthCm }
    let saved = false
    await this.act(() => fish.api.setLength(f, photo.id, body), () => {
      saved = true
      this.lengthCommand = null
      wx.showToast({ title: '已保存', icon: 'success' })
      return this.load()
    })
    return saved
  },
  // 发起品相评分：先直接发起，后端回 409 KOI_SCORE_LENGTH_REQUIRED 才弹补体长，保存成功后再发起一次（取消或没保存则停）。
  // 后端先查品种再查体长：品种不支持直接提示“这个品种暂不支持评分”，不问体长。
  // 命令编号按照片+体长存，失败重试沿用；成功后进结果页。其余拒绝（尺寸不支持、排队太多、服务不可用）由 act 提示后端的文字，不跳转。
  // 被 AI 会员拒绝（402 AI_*）：弹窗显示后台的中文提示，两个按钮“入口文字 / 取消”，不再弹通用提示。
  async startScore(e) {
    const id = e.currentTarget.dataset.id
    let photo = this.photo(id)
    if (!photo || photo.isVideo || !this.data.canManage || this.data.busy) return
    let needLength = false
    const send = p => {
      const key = 'score:' + p.id + ':' + p.lengthCm, commandId = this.voidCommands[key] || (this.voidCommands[key] = f.uuid())
      return this.act(() => fish.api.requestScore(f, p.id, commandId), () => {
        delete this.voidCommands[key]
        // 发起评分 = 用了一次 AI：额度细线重新读取
        quota.invalidate()
        f.route(fish.SCORE_PAGE + '?photo_id=' + encodeURIComponent(p.id))
      }, error => {
        const code = error && error.reason_code
        if (code === 'KOI_SCORE_LENGTH_REQUIRED') { needLength = true; return true }
        if (code === 'KOI_SCORE_VARIETY_UNSUPPORTED') { wx.showToast({ title: '这个品种暂不支持评分', icon: 'none' }); return true }
        if (aiDenial.denialCode(code)) { this.showDenial(error); return true }
        return false
      })
    }
    await send(photo)
    if (!needLength) return
    if (!(await this.editLength(e))) return
    photo = this.photo(id)
    if (!photo || photo.lengthCm === null) return
    return send(photo)
  },
  // AI 会员拒绝的弹窗：先读一次总览看 can_manage（读不到当普通成员），页面切走或换账号就不弹。
  async showDenial(error) {
    const scope = f.session.snapshot()
    const denial = await aiDenial.denialView(f, error)
    if (!denial || this.unloaded || !f.session.matches(scope)) return
    // 微信弹窗按钮最多 4 个字：普通成员的“请联系公司管理员”放进正文，按钮写“查看会员”（去总览页）
    const long = denial.entryText.length > 4
    const r = await this.confirm({ title: '暂时不能评分', content: long ? denial.message + '，' + denial.entryText + '办理' : denial.message, confirmText: long ? '查看会员' : denial.entryText, cancelText: '取消' })
    if (r.confirm && !this.unloaded && f.session.matches(scope)) f.route(denial.entryUrl)
  },
  // 打开评分结果页（点角标或菜单）；能看详情的人都能看。
  openScore(e) {
    const photo = this.photo(e.currentTarget.dataset.id)
    if (!photo || photo.isVideo || !photo.score) return
    f.route(fish.SCORE_PAGE + '?photo_id=' + encodeURIComponent(photo.id))
  },
  async voidPhoto(e) {
    const photo = this.photo(e.currentTarget.dataset.id)
    if (!photo || !photo.canVoid || this.data.busy) return
    const r = photo.isVideo
      ? await this.confirm({ title: '作废这段视频？', content: (photo.date ? photo.date + ' 拍的这段' : '这段视频') + '作废后不再出现在成长记录里，视频文件会被删除。', confirmText: '作废', cancelText: '不作废' })
      : await this.confirm({ title: '作废这张照片？', content: (photo.date ? photo.date + ' 拍的这张' : '这张照片') + '作废后不再出现在成长记录里。', confirmText: '作废', cancelText: '不作废' })
    if (!r.confirm) return
    const key = 'photo:' + photo.id, commandId = this.voidCommands[key] || (this.voidCommands[key] = f.uuid())
    return this.act(() => fish.api.voidPhoto(f, photo.id, commandId), () => {
      delete this.voidCommands[key]
      wx.showToast({ title: '已作废', icon: 'success' })
      return this.load()
    })
  },
  // 待上传：上传失败的进同步页处理；视频在播放页直接播本机文件；照片点开看本机原图。
  openPending(e) {
    const item = this.data.pending.find(x => x.id === e.currentTarget.dataset.id)
    if (!item) return
    if (item.failed) { f.route('/pages/sync/index'); return }
    if (item.isVideo) { if (item.video) this.openPlay(playUrl({ local: item.video, duration: item.durationS })); return }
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
