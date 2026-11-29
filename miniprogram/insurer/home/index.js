// 保险首页（占位，后续任务填内容）
const s = require('../shared')
const base = s.define({}, async function () {})
Page({ ...base, onShow() { if (typeof wx.hideHomeButton === 'function') { try { wx.hideHomeButton() } catch (_) {} } return base.onShow.call(this) } })
