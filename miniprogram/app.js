const config = require('./config')
const storage = require('./services/storage')
const cloudSvc = require('./services/cloud')

App({
  globalData: {
    openid: '',
    userProfile: null,
  },
  onLaunch() {
    if (!wx.cloud) {
      console.error('请在基础库 2.2.3 或以上使用云能力')
    } else {
      wx.cloud.init({
        env: config.envId,
        traceUser: true,
      })
    }
    // 自动静默登录并确保用户记录
    const cached = wx.getStorageSync('user') || {}
    this.globalData.openid = cached.openid || ''
    this.globalData.userProfile = cached.profile || null
    ;(async () => {
      try {
        const openid = await cloudSvc.loginAndEnsureUser(cached.profile || null)
        this.globalData.openid = openid
        const user = { ...cached, openid }
        storage.setLocalUser(user)
      } catch (e) {
        console.warn('auto login failed', e)
      }
    })()
  }
})
