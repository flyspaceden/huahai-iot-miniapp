// 锦鲤鱼视频播放页：先显示封面和“正在下载…”，下好后用 <video> 播放临时文件；下载失败显示错误和“重试”。
// 参数：asset_id（视频）、thumb（封面小图编号，可空）、duration（秒）；本机待传视频用 local（本机路径），直接播不下载。
// 同一次打开小程序期间按 账号|公司|asset_id 缓存临时路径，再看不重复下载；离开页面或账号公司已切后晚到的结果丢弃。
const f = require('../../../services/farm')
const koiFish = require('../../../services/koi-fish')
const { displayError } = require('../../../services/labels')

// 模块级缓存：账号|公司|asset_id → 临时文件路径（小程序关掉后自然失效）；换账号或公司不会拿到别人的缓存。
const cache = new Map()

Page({
  data: { src: '', cover: '', durationLabel: '', loading: false, error: '' },
  onLoad(options = {}) {
    this.assetId = options.asset_id || ''
    this.thumb = options.thumb || ''
    this.local = options.local || ''
    this.unloaded = false
    const seconds = Number(options.duration)
    this.setData({ durationLabel: options.duration !== undefined && options.duration !== '' && Number.isFinite(seconds) ? koiFish.durationText(seconds) : '' })
    wx.setNavigationBarTitle({ title: '鱼的视频' })
    if (this.local) { this.setData({ src: this.local }); return }
    if (!this.assetId) { this.setData({ error: '缺少视频，请从鱼档案进入' }); return }
    this.loadCover()
    return this.play()
  },
  onUnload() { this.unloaded = true; this.sequence = (this.sequence || 0) + 1 },

  // 每次读取记下快照和序号：页面卸载、重试或账号公司已切时旧结果作废。
  ticket() {
    const scope = f.session.snapshot(), sequence = this.sequence = (this.sequence || 0) + 1
    return { scope, active: () => !this.unloaded && sequence === this.sequence && f.session.matches(scope) }
  },
  // 封面小图：失败就留空底色，不影响播放。
  async loadCover() {
    if (!this.thumb) return
    const scope = f.session.snapshot(), active = () => !this.unloaded && f.session.matches(scope)
    try {
      const file = await f.files.download(this.thumb, { scope, active })
      if (active() && file) this.setData({ cover: file })
    } catch (_) {}
  },
  cacheKey(scope = f.session.snapshot()) { return scope.userId + '|' + scope.organizationId + '|' + this.assetId },
  async play() {
    if (!this.assetId || this.unloaded) return
    const { scope, active } = this.ticket()
    const key = this.cacheKey(scope)
    if (cache.has(key)) { this.setData({ src: cache.get(key), loading: false, error: '' }); return }
    this.setData({ loading: true, error: '' })
    try {
      const file = await f.files.download(this.assetId, { purpose: 'VIEW', scope, active })
      if (!file) throw new Error('视频下载失败，请重试')
      // 结果还算数（页面没走、账号公司没切）才写缓存。
      if (!active()) return
      cache.set(key, file)
      this.setData({ src: file, loading: false })
    } catch (error) {
      if (!active() || (error && error.reason_code === 'CONTEXT_CHANGED')) return
      this.setData({ loading: false, error: displayError(error) })
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
    }
  },
  retry() { return this.play() },
  // 临时文件失效（比如被系统清掉）时去掉缓存，让“重试”重新下载。
  onVideoError() {
    if (this.local) { this.setData({ error: '本机视频无法播放' }); return }
    cache.delete(this.cacheKey())
    this.setData({ src: '', error: '视频无法播放，请重试' })
  },
})
