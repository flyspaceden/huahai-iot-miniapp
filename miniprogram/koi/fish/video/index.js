// 锦鲤“我的鱼”拍鱼视频：上方提示“横着拍、对准一条鱼、30 秒以内”；现场拍或从相册选一段，显示封面 + 时长，填拍摄时间，保存进离线队列。
// 参数：fish_id、code（显示用）。全程不依赖网络：保存只入本机队列，随后顺手触发一次同步（不等结果）。
// 队列项 files 顺序固定为 [视频, 封面]；补传时依次上传，素材编号放进 attachments，再 POST /koi/fish/{id}/photos（media_kind:'VIDEO'）。
const f = require('../../../services/farm')
const koiFish = require('../../../services/koi-fish')
const clock = require('../../../services/record-time')
const { displayError } = require('../../../services/labels')

const TIP = '横着拍、对准一条鱼、30 秒以内'
const FUTURE_ERROR = '拍摄时间不能晚于现在'
const PENDING_ERROR = '手机里待上传的视频已超过 100MB，请先联网上传再拍'

// 用户选的时间：须能解析、不能晚于现在；不合规返回 null。
function pastTime(value) { try { return clock.actual(value) } catch (_) { return null } }

const cancelled = error => /cancel/i.test(String(error && (error.errMsg || error.message) || ''))
const validSize = file => !!file && typeof file.size === 'number' && Number.isFinite(file.size) && file.size > 0

Page({
  data: {
    fishId: '', code: '', tip: TIP, canManage: false,
    cover: '', durationLabel: '', source: '', takenAt: '',
    choosing: false, saving: false, error: '',
  },
  onLoad(options = {}) {
    this.fishId = options.fish_id || ''
    this.code = options.code || ''
    this.picked = null
    this.saving = false
    this.choosing = false
    // 选取单独计数：打开相机/相册时页面会先 onHide、回来再 onShow，所以 onHide 不能作废选取结果，只在 onUnload 作废。
    this.captureSequence = 0
  },
  onShow() {
    this.hidden = false
    if (!f.requireCompany(this)) return
    const canManage = !!f.permissions()['koi.fish.manage']
    const error = !this.fishId ? '缺少鱼，请从鱼的详情页进入' : !canManage ? '当前账号没有管理鱼档案的权限，请联系公司管理人员' : this.data.error
    this.setData({ fishId: this.fishId, code: this.code, canManage, error })
    wx.setNavigationBarTitle({ title: this.code ? this.code + ' · 拍视频' : '拍鱼视频' })
  },
  onHide() { this.hidden = true; this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.onHide(); this.unloaded = true; this.captureSequence = (this.captureSequence || 0) + 1 },

  takeVideo() { return this.choose('camera') },
  pickAlbum() { return this.choose('album') },
  // 选一段视频：现场拍的用手机时间（DEVICE）；相册选的默认现在，由用户改（USER_REPORTED）。
  async choose(source) {
    if (this.choosing || this.saving || !this.fishId || !this.data.canManage) return
    const scope = f.session.snapshot(), ticket = this.captureSequence = (this.captureSequence || 0) + 1
    const active = () => !this.unloaded && ticket === this.captureSequence && f.session.matches(scope)
    this.choosing = true
    this.setData({ choosing: true, error: '' })
    try {
      const picked = await f.files.captureVideo([source])
      if (!active()) return
      if (!picked || !picked.video || !picked.video.local_path || !picked.cover || !picked.cover.local_path) { this.setData({ error: '没有拿到视频，请重选' }); return }
      this.picked = picked
      const device = source === 'camera'
      this.setData({
        cover: picked.cover.local_path, durationLabel: koiFish.durationText(picked.duration),
        source: device ? 'DEVICE' : 'USER_REPORTED',
        takenAt: device ? (picked.device_capture_at || new Date().toISOString()) : new Date().toISOString(), error: '',
      })
    } catch (error) {
      // 取消不提示；其他失败把原因显示在页面上。
      if (!active() || cancelled(error)) return
      this.setData({ error: displayError(error) })
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
    } finally {
      this.choosing = false
      if (!this.unloaded) this.setData({ choosing: false })
    }
  },
  rechoose() {
    if (this.saving) return
    this.picked = null
    this.setData({ cover: '', durationLabel: '', source: '', takenAt: '', error: '' })
  },
  timeChange(e) {
    if (this.saving || this.data.source !== 'USER_REPORTED') return
    const value = e.detail.value
    this.setData({ takenAt: value, error: pastTime(value) ? '' : FUTURE_ERROR })
  },

  save() {
    // 同步置位：连点两次只入队一条。
    if (this.saving) return
    const picked = this.picked
    if (!this.fishId || !this.data.canManage) return
    if (!picked) { this.setData({ error: '请先拍视频或从相册选一段' }); return }
    const { video, cover } = picked
    if (!validSize(video) || !validSize(cover)) { this.setData({ error: '读取不到视频大小，请重选' }); return }
    if (video.size > koiFish.MAX_VIDEO_BYTES) { this.setData({ error: '视频超过 20MB，请换一段' }); return }
    const device = this.data.source === 'DEVICE'
    const takenAt = device ? this.data.takenAt : pastTime(this.data.takenAt)
    if (!takenAt) { this.setData({ error: FUTURE_ERROR }); return }
    // 手机里待上传的视频（含这一段）合计超过 100MB 时不入队。
    if (koiFish.pendingVideoBytes(f.queue.list()) + video.size + cover.size > koiFish.PENDING_VIDEO_LIMIT_BYTES) { this.setData({ error: PENDING_ERROR }); return }
    this.saving = true
    this.setData({ saving: true, error: '' })
    try {
      f.queue.add({ path: koiFish.photoPath(this.fishId), payload: { taken_at: takenAt, time_source: device ? 'DEVICE' : 'USER_REPORTED', media_kind: 'VIDEO', duration_s: picked.duration }, files: [video, cover], kind: 'record', requiredAttachments: true })
    } catch (error) {
      this.saving = false
      this.setData({ saving: false, error: displayError(error) })
      return
    }
    // 入队即算保存成功；同步不等结果、异常吞掉（失败的项留在待同步列表里可重试）。
    // 同步完再把已同步的视频从手机里删掉（释放本机空间）。
    Promise.resolve().then(() => f.queue.synchronize()).then(() => koiFish.releaseSyncedVideos(f.queue, wx)).catch(() => {})
    const done = online => {
      wx.showToast({ title: online ? '已保存，正在上传' : '已保存，联网后自动上传', icon: 'none' })
      // 返回失败（如直接打开本页、没有上一页）时改去鱼详情页，免得按钮一直“正在保存…”。
      const detail = () => wx.redirectTo({ url: '/koi/fish/detail/index?fish_id=' + encodeURIComponent(this.fishId) })
      if (!this.unloaded) { try { wx.navigateBack({ delta: 1, fail: detail }) } catch (_) { detail() } }
    }
    try { wx.getNetworkType({ success: r => done(!!r && r.networkType !== 'none'), fail: () => done(false) }) }
    catch (_) { done(false) }
  },
})
