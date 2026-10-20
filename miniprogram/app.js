const farm = require('./services/farm')
App({
  onLaunch() {
    wx.onNetworkStatusChange(({ isConnected }) => { if (isConnected) farm.queue.synchronize().catch(() => {}) })
  },
  onShow() { if (farm.session.snapshot().organizationId) farm.queue.synchronize().catch(() => {}); farm.alerts.start() },
  onHide() { farm.alerts.stop() }
})
