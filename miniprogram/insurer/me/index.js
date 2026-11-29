// 保险公司人员“我的”：姓名、所属保险公司、身份，退出登录。本期没有提醒开关、服务号绑定、扫码登录大屏。
const s = require('../shared')
const tokens = require('../../styles/tokens')
const base = s.define({ name: '', insurerName: '', logoutError: '' }, async function (ctx) {
  const me = await ctx.api.get('/me')
  const local = ctx.f.session.snapshot().insurer || {}
  ctx.set({ name: me && me.display_name || '', insurerName: me && me.insurer && me.insurer.name || local.name || '' })
})
Page({
  ...base,
  onShow() {
    if (typeof wx.hideHomeButton === 'function') { try { wx.hideHomeButton() } catch (_) {} }
    return base.onShow.call(this)
  },
  confirmLogout() {
    if (this.loggingOut) return
    wx.showModal({
      title: '退出登录', content: '确定要退出登录吗？', confirmText: '退出', confirmColor: tokens.crit,
      success: res => { if (res && res.confirm) this.logout() },
    })
  },
  async logout() {
    if (this.loggingOut) return
    this.loggingOut = true; this.sequence = (this.sequence || 0) + 1
    let outcome
    try { outcome = await s.f.logout() } catch (error) { outcome = error } finally { this.loggingOut = false }
    if (!outcome || outcome.localExitSucceeded !== true) {
      this.setData({ logoutError: outcome && outcome.reason_code === 'CONTEXT_CHANGED' ? '账号刚刚换过，没有退出现在的账号，请看清后再试。' : '退出没有成功，请再试一次。退出完成前先别关掉小程序。' })
      return
    }
    s.f.loginRoot(this, outcome.serverExitSucceeded === true ? undefined : new Error('已经退出了，但当时网络不好，没确认成功。联网后重新登录就行。'))
  },
})
