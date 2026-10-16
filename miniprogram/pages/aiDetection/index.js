Page({
  onGoDisease() {
    wx.navigateTo({ url: '/pages/chatBot/chatBot?feature=traits' })
  },
  onGoSound() {
    wx.navigateTo({ url: '/pages/chatBot/chatBot?feature=sound' })
  }
})
