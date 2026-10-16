Page({
  goHome() {
    wx.switchTab({ url: '/pages/home/index' })
  },
  goSupport() {
    wx.switchTab({ url: '/pages/user/index' })
  }
})
