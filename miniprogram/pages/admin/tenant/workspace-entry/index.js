Page({
  onLoad(options = {}) {
    const tenantId = options.tenantId ? decodeURIComponent(options.tenantId) : ''
    const tenantName = options.tenantName ? decodeURIComponent(options.tenantName) : ''
    const query = [`view=tenant-workspace`]
    if (tenantId) query.push(`tenantId=${encodeURIComponent(tenantId)}`)
    if (tenantName) query.push(`tenantName=${encodeURIComponent(tenantName)}`)
    wx.redirectTo({
      url: `/pages/admin/index?${query.join('&')}`
    })
  }
})
