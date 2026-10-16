function requestLocation(resolve) {
  wx.getLocation({
    type: 'gcj02',
    isHighAccuracy: true,
    highAccuracyExpireTime: 3000,
    success(loc) { resolve(loc) },
    fail() {
      wx.getFuzzyLocation({
        type: 'gcj02',
        success(loc) { resolve(loc) },
        fail() { resolve(null) }
      })
    }
  })
}

function getLocationIfPermitted() {
  return new Promise((resolve) => {
    wx.getSetting({
      success(res) {
        const status = res.authSetting['scope.userLocation']
        if (status === true) {
          requestLocation(resolve)
        } else if (status === undefined) {
          wx.authorize({
            scope: 'scope.userLocation',
            success() { requestLocation(resolve) },
            fail() { resolve(null) }
          })
        } else {
          wx.showModal({
            title: '需要定位权限',
            content: '请允许访问位置，以便记录照片拍摄地点',
            confirmText: '去设置',
            success(modalRes) {
              if (modalRes.confirm) {
                wx.openSetting({ complete: () => resolve(null) })
              } else {
                resolve(null)
              }
            },
            fail() { resolve(null) }
          })
        }
      },
      fail() { resolve(null) }
    })
  })
}

module.exports = { getLocationIfPermitted }
