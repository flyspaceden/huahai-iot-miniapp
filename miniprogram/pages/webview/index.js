// 内嵌网页：目前只用于服务号绑定（?url= 为后端发的一次性绑定地址）。
// 只打开与业务接口同一站点的 https 地址；返回“我的”页时那边会重新读取绑定状态。
const f = require('../../services/farm')
const { safeUrl } = require('../../services/oa-binding')

Page({
  data: { url: '', error: '' },
  onLoad(options = {}) {
    let raw = ''
    try { raw = decodeURIComponent(options.url || '') } catch (_) { raw = '' }
    const url = safeUrl(raw, f.config && f.config.apiBaseUrl)
    if (options.title && wx.setNavigationBarTitle) { try { wx.setNavigationBarTitle({ title: decodeURIComponent(options.title) }) } catch (_) {} }
    this.setData(url ? { url, error: '' } : { url: '', error: '链接无效或已过期，请返回后重新点“绑定服务号”' })
  },
  back() { wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/user/index' }) }) },
})
