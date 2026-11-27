const farm = require('./services/farm')
const HOME = '/pages/home/index'

App({
  onLaunch() {
    wx.onNetworkStatusChange(({ isConnected }) => { if (isConnected) return this.resumeSession() })
    this.watchUpdates()
  },
  // 新版本下载好后提示重启：后端升级后旧版页面不再可用，不能等微信下次冷启动才更新。
  watchUpdates() {
    if (typeof wx.getUpdateManager !== 'function') return
    const manager = wx.getUpdateManager()
    manager.onUpdateReady(() => {
      const apply = () => { try { manager.applyUpdate() } catch (_) { /* 下次冷启动再更新 */ } }
      wx.showModal({ title: '发现新版本', content: '新版本已准备好，重启后即可使用', showCancel: false, confirmText: '立即重启', success: apply, fail: apply })
    })
    if (typeof manager.onUpdateFailed === 'function') manager.onUpdateFailed(() => {})
  },
  // 通知、收藏或分享里的旧页面路径已不存在：回到首页，而不是停在“页面不存在”。
  onPageNotFound() { wx.reLaunch({ url: HOME }) },
  async resumeSession() {
    const epoch = this.lifecycleEpoch || 0
    try {
      const scope = await farm.ensureAdminSession()
      if (epoch !== (this.lifecycleEpoch || 0) || !farm.session.matches(scope)) return
      if (scope.organizationId) farm.queue.synchronize().catch(() => {})
      if (this.foreground) farm.alerts.start()
    } catch (_) { /* 恢复失败时保持队列与预警锁定，等待下次在线核对。 */ }
  },
  onShow() {
    this.foreground = true; this.lifecycleEpoch = (this.lifecycleEpoch || 0) + 1
    // 每次回到前台扫一遍：已同步的鱼视频删掉本机文件，免得小程序本机空间被占满。
    try { if (farm.releaseVideos) farm.releaseVideos() } catch (_) {}
    return this.resumeSession()
  },
  onHide() { this.foreground = false; this.lifecycleEpoch = (this.lifecycleEpoch || 0) + 1; farm.alerts.stop() }
})
