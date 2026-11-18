const farm = require('./services/farm')
App({
  onLaunch() {
    wx.onNetworkStatusChange(({ isConnected }) => { if (isConnected) return this.resumeSession() })
  },
  async resumeSession() {
    const epoch = this.lifecycleEpoch || 0
    try {
      const scope = await farm.ensureAdminSession()
      if (epoch !== (this.lifecycleEpoch || 0) || !farm.session.matches(scope)) return
      if (scope.organizationId) farm.queue.synchronize().catch(() => {})
      if (this.foreground) farm.alerts.start()
    } catch (_) { /* 恢复失败时保持队列与预警锁定，等待下次在线核对。 */ }
  },
  onShow() { this.foreground = true; this.lifecycleEpoch = (this.lifecycleEpoch || 0) + 1; return this.resumeSession() },
  onHide() { this.foreground = false; this.lifecycleEpoch = (this.lifecycleEpoch || 0) + 1; farm.alerts.stop() }
})
