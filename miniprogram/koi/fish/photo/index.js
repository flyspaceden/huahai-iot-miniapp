// 锦鲤“我的鱼”拍鱼照片：上半部分是拍摄指引；拍照或从相册选一张，填体长（选填）和拍摄时间，保存进离线队列。
// 参数：fish_id、code（显示用）。全程不依赖网络：保存只入本机队列，随后顺手触发一次同步（不等结果）。
// 队列 kind:'record' 会把 client_command_id 写进请求体；补传时先上传文件，素材编号放进 attachments，再 POST /koi/fish/{id}/photos；
// 发过却没拿到回执的，重试前先查 /sync/receipts/{id}，同一张照片不会登记两次。
const f = require('../../../services/farm')
const koiFish = require('../../../services/koi-fish')
const clock = require('../../../services/record-time')
const { displayError } = require('../../../services/labels')

const GUIDE = ['用蓝色的盆装鱼', '手机在盆的正上方往下拍', '一次只拍一条鱼', '整条鱼都要拍进去', '鱼头朝上']
const SIZE_ERROR = '照片超过 20MB，请换一张'
const LENGTH_ERROR = '体长请填 1 到 150 之间的数，最多一位小数'
const FUTURE_ERROR = '拍摄时间不能晚于现在'

// 体长：空 = 不填（null）；否则 1.0–150.0、最多一位小数；不合规返回 undefined。
function parseLength(text) {
  const raw = String(text === undefined || text === null ? '' : text).trim()
  if (!raw) return null
  if (!/^\d{1,3}(\.\d)?$/.test(raw)) return undefined
  const value = Number(raw)
  return value >= 1 && value <= 150 ? value : undefined
}

// 用户选的时间：须能解析、不能晚于现在；不合规返回 null。
function pastTime(value) { try { return clock.actual(value) } catch (_) { return null } }

const cancelled = error => /cancel/i.test(String(error && (error.errMsg || error.message) || ''))

Page({
  data: {
    fishId: '', code: '', guide: GUIDE, canManage: false,
    preview: '', source: '', lengthText: '', takenAt: '',
    choosing: false, saving: false, error: '',
  },
  onLoad(options = {}) {
    this.fishId = options.fish_id || ''
    this.code = options.code || ''
    this.file = null
    this.saving = false
    this.choosing = false
    // 选图单独计数：打开相机/相册时页面会先 onHide、回来再 onShow，所以 onHide 不能作废选图结果，只在 onUnload 作废。
    this.captureSequence = 0
  },
  onShow() {
    this.hidden = false
    if (!f.requireCompany(this)) return
    const canManage = !!f.permissions()['koi.fish.manage']
    const error = !this.fishId ? '缺少鱼，请从鱼的详情页进入' : !canManage ? '当前账号没有管理鱼档案的权限，请联系公司管理人员' : this.data.error
    this.setData({ fishId: this.fishId, code: this.code, canManage, error })
    wx.setNavigationBarTitle({ title: this.code ? this.code + ' · 拍照' : '拍鱼照片' })
  },
  onHide() { this.hidden = true; this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.onHide(); this.unloaded = true; this.captureSequence = (this.captureSequence || 0) + 1 },

  takePhoto() { return this.choose('camera') },
  pickAlbum() { return this.choose('album') },
  // 选一张照片：现场拍的用手机拍摄时刻（DEVICE）；相册选的默认现在，由用户改（USER_REPORTED）。
  async choose(source) {
    if (this.choosing || this.saving || !this.fishId || !this.data.canManage) return
    const scope = f.session.snapshot(), ticket = this.captureSequence = (this.captureSequence || 0) + 1
    const active = () => !this.unloaded && ticket === this.captureSequence && f.session.matches(scope)
    this.choosing = true
    this.setData({ choosing: true, error: '' })
    try {
      const files = await f.files.capture([source], ['image'], 1)
      if (!active()) return
      const file = Array.isArray(files) && files[0]
      if (!file || !file.local_path) { this.setData({ error: '没有拿到照片，请重试' }); return }
      this.file = file
      const device = source === 'camera'
      this.setData({ preview: file.local_path, source: device ? 'DEVICE' : 'USER_REPORTED', takenAt: device ? (file.device_capture_at || new Date().toISOString()) : new Date().toISOString(), error: '' })
    } catch (error) {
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
    this.file = null
    this.setData({ preview: '', source: '', takenAt: '', error: '' })
  },
  lengthInput(e) { this.setData({ lengthText: e.detail.value, error: '' }) },
  timeChange(e) {
    if (this.saving || this.data.source !== 'USER_REPORTED') return
    const value = e.detail.value
    this.setData({ takenAt: value, error: pastTime(value) ? '' : FUTURE_ERROR })
  },

  save() {
    // 同步置位：连点两次只入队一条。
    if (this.saving) return
    const file = this.file
    if (!this.fishId || !this.data.canManage) return
    if (!file) { this.setData({ error: '请先拍照或从相册选一张' }); return }
    if (typeof file.size !== 'number' || !Number.isFinite(file.size) || file.size <= 0) { this.setData({ error: '读取不到照片大小，请重新选' }); return }
    if (file.size > koiFish.MAX_PHOTO_BYTES) { this.setData({ error: SIZE_ERROR }); return }
    const length = parseLength(this.data.lengthText)
    if (length === undefined) { this.setData({ error: LENGTH_ERROR }); return }
    const device = this.data.source === 'DEVICE'
    const takenAt = device ? this.data.takenAt : pastTime(this.data.takenAt)
    if (!takenAt) { this.setData({ error: FUTURE_ERROR }); return }
    this.saving = true
    this.setData({ saving: true, error: '' })
    try {
      f.queue.add({ path: koiFish.photoPath(this.fishId), payload: { taken_at: takenAt, time_source: device ? 'DEVICE' : 'USER_REPORTED', length_cm: length }, files: [file], kind: 'record', requiredAttachments: true })
    } catch (error) {
      this.saving = false
      this.setData({ saving: false, error: displayError(error) })
      return
    }
    // 入队即算保存成功；同步不等结果、异常吞掉（失败的项留在待同步列表里可重试）。
    Promise.resolve().then(() => f.queue.synchronize()).catch(() => {})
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
