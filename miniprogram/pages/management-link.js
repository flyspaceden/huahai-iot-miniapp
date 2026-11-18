function copyBackend(platform) {
  platform.setClipboardData({
    data: 'https://iot-admin.huahainongke.com/',
    success: () => platform.showToast({ title: '后台网址已复制', icon: 'none' }),
    fail: () => platform.showToast({ title: '复制失败，请重试', icon: 'none' }),
  })
}
module.exports = { copyBackend }
